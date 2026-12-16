import type { CdpSession } from "../cdp/client.ts";
import { safeCompileRegex } from "./secret.ts";

export type AssetBlockMode = "none" | "media" | "strict";

export interface CapturedNetEntry {
  index: number;
  requestId: string;
  url: string;
  method: string;
  resourceType: string;
  status: number;
  mimeType: string;
  timestamp: number;
  durationMs: number;
  bodyText?: string;
  json?: unknown;
  truncated?: boolean;
  bodySize: number;
}

interface PendingReq {
  requestId: string;
  url: string;
  method: string;
  resourceType: string;
  startedAt: number;
  status?: number;
  mimeType?: string;
  countedForSettle: boolean;
}

interface NetWaiter {
  pattern: RegExp;
  status?: number;
  sinceMs: number;
  resolve: (entry: CapturedNetEntry) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

const MAX_RING_ENTRIES = 50;
const MAX_BODY_BYTES = 256 * 1024; // 256 KB raw body cap per entry

const SETTLE_IGNORED_TYPES = new Set([
  "WebSocket",
  "EventSource",
  "Ping",
  "CSPViolationReport",
  "Media",
  "Font",
  "Image",
]);

const ANALYTICS_HOST_RE =
  /(google-analytics\.com|googletagmanager\.com|doubleclick\.net|facebook\.net|segment\.(io|com)|mixpanel\.com|amplitude\.com|sentry\.io|datadoghq\.com|hotjar\.com|clarity\.ms|posthog\.com|intercom\.io|newrelic\.com|nr-data\.net|fullstory\.com|heap\.io|braze\.com|branch\.io|appsflyer\.com|clevertap\.com|moengage\.com|px\.ads\.linkedin\.com|log\.|telemetry\.)/i;

const BLOCK_PATTERNS: Record<AssetBlockMode, string[]> = {
  none: [],
  media: [
    "*.png",
    "*.jpg",
    "*.jpeg",
    "*.webp",
    "*.gif",
    "*.avif",
    "*.svg",
    "*.ico",
    "*.mp4",
    "*.webm",
    "*.m3u8",
    "*.ts",
    "*.mp3",
    "*.woff",
    "*.woff2",
    "*.ttf",
    "*.otf",
  ],
  strict: [
    "*.png",
    "*.jpg",
    "*.jpeg",
    "*.webp",
    "*.gif",
    "*.avif",
    "*.svg",
    "*.ico",
    "*.mp4",
    "*.webm",
    "*.m3u8",
    "*.mp3",
    "*.woff",
    "*.woff2",
    "*.ttf",
    "*.otf",
    "*.css",
    "*google-analytics.com*",
    "*googletagmanager.com*",
    "*doubleclick.net*",
    "*hotjar.com*",
    "*clarity.ms*",
    "*segment.io*",
  ],
};

function isJsonOrGraphql(mimeType: string, url: string): boolean {
  const m = mimeType.toLowerCase();
  if (m.includes("json") || m.includes("graphql")) return true;
  if (m.includes("text/plain") && /\/(api|graphql|v\d+)\b/i.test(url)) return true;
  return false;
}

/**
 * Lightweight dot/bracket JSON projector (`pick`):
 * Examples:
 * - `"data.items"`
 * - `"response.snippets[].data.{name: name.text, price: normal_price.text}"`
 * - `"items[0:5].{title, price}"`
 * - `"results[].name"`
 */
export function projectJson(data: unknown, pick?: string, maxItems = 20): unknown {
  if (!pick || !pick.trim()) return data;
  const trimmed = pick.trim();

  // Check for trailing object projection: `.{k1, alias: a.b}`
  let pathExpr = trimmed;
  let objSpec: string | null = null;
  const braceIdx = trimmed.indexOf(".{");
  if (braceIdx !== -1 && trimmed.endsWith("}")) {
    pathExpr = trimmed.slice(0, braceIdx);
    objSpec = trimmed.slice(braceIdx + 2, -1);
  } else if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
    pathExpr = "";
    objSpec = trimmed.slice(1, -1);
  }

  let current = pathExpr ? evalPath(data, pathExpr, maxItems) : data;
  if (objSpec !== null) {
    const fields = parseObjectSpec(objSpec);
    if (Array.isArray(current)) {
      current = current.slice(0, maxItems).map((item) => pickFields(item, fields));
    } else if (current && typeof current === "object") {
      current = pickFields(current, fields);
    }
  } else if (Array.isArray(current) && current.length > maxItems) {
    current = current.slice(0, maxItems);
  }
  return current;
}

function parseObjectSpec(spec: string): Array<{ alias: string; path: string }> {
  const out: Array<{ alias: string; path: string }> = [];
  for (const raw of spec.split(",")) {
    const part = raw.trim();
    if (!part) continue;
    const colon = part.indexOf(":");
    if (colon !== -1) {
      const alias = part.slice(0, colon).trim();
      const path = part.slice(colon + 1).trim();
      if (alias && path) out.push({ alias, path });
    } else {
      const alias = part.split(".").pop() ?? part;
      out.push({ alias, path: part });
    }
  }
  return out;
}

function pickFields(
  item: unknown,
  fields: Array<{ alias: string; path: string }>
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const f of fields) {
    result[f.alias] = evalPath(item, f.path, 20);
  }
  return result;
}

function evalPath(value: unknown, pathExpr: string, maxItems: number): unknown {
  const tokens = pathExpr.split(".").filter(Boolean);
  let curr: unknown = value;

  for (let i = 0; i < tokens.length; i++) {
    if (curr === null || curr === undefined) return undefined;
    const tok = tokens[i]!;
    const bracketMatch = tok.match(/^([^[\]]*)\[(.*)\]$/);

    if (!bracketMatch) {
      if (Array.isArray(curr)) {
        // Implicit map across array elements
        const rest = tokens.slice(i).join(".");
        return curr
          .slice(0, maxItems)
          .map((el) => evalPath(el, rest, maxItems))
          .filter((v) => v !== undefined);
      }
      if (typeof curr === "object") {
        curr = (curr as Record<string, unknown>)[tok];
      } else {
        return undefined;
      }
      continue;
    }

    const key = bracketMatch[1]!;
    const idxSpec = bracketMatch[2]!.trim();

    if (key) {
      if (typeof curr === "object" && !Array.isArray(curr)) {
        curr = (curr as Record<string, unknown>)[key];
      } else if (Array.isArray(curr)) {
        curr = curr.map((el) =>
          el && typeof el === "object" ? (el as Record<string, unknown>)[key] : undefined
        );
      } else {
        return undefined;
      }
    }

    if (!Array.isArray(curr)) return undefined;

    if (idxSpec === "") {
      // Broadcast `[]` over remaining tokens
      const rest = tokens.slice(i + 1).join(".");
      if (!rest) return curr.slice(0, maxItems);
      const mapped = curr
        .slice(0, maxItems)
        .map((el) => evalPath(el, rest, maxItems))
        .filter((v) => v !== undefined);
      return mapped;
    }

    if (idxSpec.includes(":")) {
      const [sRaw, eRaw] = idxSpec.split(":");
      const start = sRaw ? Number.parseInt(sRaw, 10) : 0;
      const end = eRaw ? Number.parseInt(eRaw, 10) : curr.length;
      const sliced = curr.slice(start, end);
      const rest = tokens.slice(i + 1).join(".");
      return rest ? sliced.map((el) => evalPath(el, rest, maxItems)) : sliced;
    }

    const idx = Number.parseInt(idxSpec, 10);
    if (!Number.isFinite(idx)) return undefined;
    curr = idx < 0 ? curr[curr.length + idx] : curr[idx];
  }

  return curr;
}

export function summarizeJsonShape(val: unknown, depth = 0): unknown {
  if (val === null || typeof val !== "object") return typeof val;
  if (Array.isArray(val)) {
    if (val.length === 0) return "Array(0)";
    if (depth >= 2) return `Array(${val.length})`;
    return { _arrayLen: val.length, sample0: summarizeJsonShape(val[0], depth + 1) };
  }
  const obj = val as Record<string, unknown>;
  const keys = Object.keys(obj);
  if (depth >= 2) return `{${keys.slice(0, 8).join(",")}${keys.length > 8 ? ",..." : ""}}`;
  const out: Record<string, unknown> = {};
  for (const k of keys.slice(0, 15)) {
    out[k] = summarizeJsonShape(obj[k], depth + 1);
  }
  if (keys.length > 15) out._moreKeys = keys.length - 15;
  return out;
}

/**
 * Per-tab XHR/Fetch JSON ring buffer, settle in-flight tracker, and C++ asset blocker.
 * Uses Network.enable — completely independent of Runtime.enable!
 */
export class NetworkTap {
  private readonly entries: CapturedNetEntry[] = [];
  private readonly inFlight = new Map<string, PendingReq>();
  private readonly waiters = new Set<NetWaiter>();
  private readonly unsubs: Array<() => void> = [];
  private seq = 0;
  private blockMode: AssetBlockMode = "none";

  constructor(private readonly session: CdpSession) {}

  get currentBlockMode(): AssetBlockMode {
    return this.blockMode;
  }

  async enable(): Promise<void> {
    await this.session.send("Network.enable", {
      maxTotalBufferSize: 16 * 1024 * 1024,
      maxResourceBufferSize: 2 * 1024 * 1024,
    });

    this.unsubs.push(
      this.session.on("Network.requestWillBeSent", (params) => {
        const requestId = String(params.requestId ?? "");
        if (!requestId) return;
        const req = (params.request ?? {}) as { url?: string; method?: string };
        const url = String(req.url ?? "");
        const method = String(req.method ?? "GET");
        const resourceType = String(params.type ?? "Other");
        const countedForSettle =
          !SETTLE_IGNORED_TYPES.has(resourceType) &&
          !url.startsWith("data:") &&
          !url.startsWith("blob:") &&
          !ANALYTICS_HOST_RE.test(url);

        this.inFlight.set(requestId, {
          requestId,
          url,
          method,
          resourceType,
          startedAt: Date.now(),
          countedForSettle,
        });
      })
    );

    this.unsubs.push(
      this.session.on("Network.responseReceived", (params) => {
        const requestId = String(params.requestId ?? "");
        const pending = this.inFlight.get(requestId);
        if (!pending) return;
        const resp = (params.response ?? {}) as { status?: number; mimeType?: string; url?: string };
        pending.status = Number(resp.status ?? 0);
        pending.mimeType = String(resp.mimeType ?? "");
        if (resp.url) pending.url = String(resp.url);
      })
    );

    this.unsubs.push(
      this.session.on("Network.loadingFailed", (params) => {
        const requestId = String(params.requestId ?? "");
        this.inFlight.delete(requestId);
      })
    );

    this.unsubs.push(
      this.session.on("Network.loadingFinished", (params) => {
        const requestId = String(params.requestId ?? "");
        const pending = this.inFlight.get(requestId);
        this.inFlight.delete(requestId);
        if (!pending) return;

        const isApiType = pending.resourceType === "XHR" || pending.resourceType === "Fetch";
        if (!isApiType) return;
        if (!isJsonOrGraphql(pending.mimeType ?? "", pending.url)) return;

        const durationMs = Date.now() - pending.startedAt;
        void this.captureBody(pending, durationMs);
      })
    );
  }

  dispose(): void {
    for (const u of this.unsubs) u();
    this.unsubs.length = 0;
    this.inFlight.clear();
    for (const w of this.waiters) {
      clearTimeout(w.timer);
      w.reject(new Error("Tab closed while waiting for network response"));
    }
    this.waiters.clear();
  }

  async setBlockAssets(mode: AssetBlockMode): Promise<AssetBlockMode> {
    const urls = BLOCK_PATTERNS[mode] ?? [];
    await this.session.send("Network.setBlockedURLs", { urls });
    this.blockMode = mode;
    return mode;
  }

  /**
   * Count of genuinely active non-polling/non-SSE/non-analytics requests open < 3000ms.
   */
  getActiveSettleCount(now = Date.now()): number {
    let count = 0;
    for (const [id, req] of this.inFlight) {
      const age = now - req.startedAt;
      if (age > 30_000) {
        // Reap abandoned entries
        this.inFlight.delete(id);
        continue;
      }
      if (req.countedForSettle && age < 3000) {
        count++;
      }
    }
    return count;
  }

  clear(): void {
    this.entries.length = 0;
  }

  list(urlPattern?: string): CapturedNetEntry[] {
    if (!urlPattern) return [...this.entries];
    const re = safeCompileRegex(urlPattern, "i");
    return this.entries.filter((e) => re.test(e.url));
  }

  getByIndex(index: number): CapturedNetEntry | undefined {
    return this.entries.find((e) => e.index === index);
  }

  latestMatching(urlPattern: string, sinceMs = 0): CapturedNetEntry | undefined {
    const re = safeCompileRegex(urlPattern, "i");
    for (let i = this.entries.length - 1; i >= 0; i--) {
      const e = this.entries[i]!;
      if (e.timestamp >= sinceMs && re.test(e.url)) return e;
    }
    return undefined;
  }

  waitForResponse(opts: {
    urlPattern: string;
    status?: number;
    timeoutMs?: number;
    sinceMs?: number;
  }): Promise<CapturedNetEntry> {
    const timeoutMs = opts.timeoutMs ?? 8000;
    const sinceMs = opts.sinceMs ?? Date.now() - 1000;
    const pattern = safeCompileRegex(opts.urlPattern, "i");

    for (let i = this.entries.length - 1; i >= 0; i--) {
      const e = this.entries[i]!;
      if (
        e.timestamp >= sinceMs &&
        pattern.test(e.url) &&
        (opts.status === undefined || e.status === opts.status)
      ) {
        return Promise.resolve(e);
      }
    }

    return new Promise<CapturedNetEntry>((resolve, reject) => {
      const waiter: NetWaiter = {
        pattern,
        status: opts.status,
        sinceMs,
        resolve,
        reject,
        timer: setTimeout(() => {
          this.waiters.delete(waiter);
          reject(
            new Error(
              `Timed out after ${timeoutMs}ms waiting for XHR/fetch matching /${opts.urlPattern}/`
            )
          );
        }, timeoutMs),
      };
      this.waiters.add(waiter);
    });
  }

  private async captureBody(pending: PendingReq, durationMs: number): Promise<void> {
    let bodyText: string | undefined;
    let json: unknown;
    let truncated = false;
    let bodySize = 0;

    try {
      const res = await this.session.send<{ body?: string; base64Encoded?: boolean }>(
        "Network.getResponseBody",
        { requestId: pending.requestId },
        5000
      );
      if (typeof res.body === "string") {
        const raw = res.base64Encoded
          ? Buffer.from(res.body, "base64").toString("utf8")
          : res.body;
        bodySize = Buffer.byteLength(raw, "utf8");
        if (bodySize > MAX_BODY_BYTES) {
          bodyText = raw.slice(0, MAX_BODY_BYTES);
          truncated = true;
        } else {
          bodyText = raw;
        }
        try {
          json = JSON.parse(raw);
        } catch {
          // Non-strict JSON or truncated
        }
      }
    } catch {
      // Response body may have been evicted before read
    }

    const entry: CapturedNetEntry = {
      index: ++this.seq,
      requestId: pending.requestId,
      url: pending.url,
      method: pending.method,
      resourceType: pending.resourceType,
      status: pending.status ?? 0,
      mimeType: pending.mimeType ?? "",
      timestamp: Date.now(),
      durationMs,
      bodyText,
      json,
      truncated,
      bodySize,
    };

    this.entries.push(entry);
    if (this.entries.length > MAX_RING_ENTRIES) {
      this.entries.shift();
    }

    for (const w of [...this.waiters]) {
      if (
        entry.timestamp >= w.sinceMs &&
        w.pattern.test(entry.url) &&
        (w.status === undefined || entry.status === w.status)
      ) {
        this.waiters.delete(w);
        clearTimeout(w.timer);
        w.resolve(entry);
      }
    }
  }
}
