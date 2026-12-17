import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { TabController } from "../browser/tab.ts";
import {
  dispatchRemoteKey,
  parseKeyModifiers,
  type KeyModifierInput,
} from "../cdp/input.ts";
import type { BrowserMode, PilotConfig } from "../config.ts";

export type HandoffStatus = "active" | "done" | "cancelled" | "expired";
export type HandoffWebhookEvent = "created" | "updated" | "completed" | "cancelled" | "expired";
export type MouseButton = "left" | "right" | "middle";

export interface CaptchaRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface HandoffViewport {
  width: number;
  height: number;
}

export interface HandoffSessionSummary {
  id: string;
  tab_id: string;
  url: string;
  title: string;
  domain: string;
  reason: string;
  status: HandoffStatus;
  viewport: HandoffViewport;
  captcha_rect: CaptchaRect | null;
  created_at: number;
  expires_at: number;
  timed_out_wait: boolean;
}

export interface HandoffFrame {
  seq: number;
  b64: string;
  width: number;
  height: number;
  device_width: number;
  device_height: number;
  timestamp_ms: number;
}

export type HandoffInputEvent =
  | {
      type: "click";
      x: number;
      y: number;
      button?: MouseButton;
      clickCount?: number;
      modifiers?: KeyModifierInput;
    }
  | {
      type: "mousedown";
      x: number;
      y: number;
      button?: MouseButton;
      clickCount?: number;
      modifiers?: KeyModifierInput;
    }
  | {
      type: "mousemove";
      x: number;
      y: number;
      button?: MouseButton | "none";
      buttons?: number;
      modifiers?: KeyModifierInput;
    }
  | {
      type: "mouseup";
      x: number;
      y: number;
      button?: MouseButton;
      clickCount?: number;
      modifiers?: KeyModifierInput;
    }
  | {
      type: "wheel";
      x: number;
      y: number;
      deltaX?: number;
      deltaY?: number;
      modifiers?: KeyModifierInput;
    }
  | {
      type: "text";
      text: string;
    }
  | {
      type: "key";
      key: string;
      code?: string;
      modifiers?: KeyModifierInput;
    }
  | { type: "back" }
  | { type: "forward" }
  | { type: "reload"; ignoreCache?: boolean };

export interface HandoffWebhookPayload {
  event: HandoffWebhookEvent;
  session: HandoffSessionSummary;
  timed_out_wait: boolean;
}

export interface HandoffStreamListener {
  onState: (summary: HandoffSessionSummary) => void;
  onFrame: (frame: HandoffFrame) => void;
  onClose?: () => void;
}

export interface HandoffStartOptions {
  tabId?: string;
  mcpSessionId?: string;
  mode?: BrowserMode;
  reason?: string;
  timeoutSec?: number;
  quality?: number;
  maxWidth?: number;
}

export interface HandoffWaitResult {
  completed: boolean;
  summary: HandoffSessionSummary;
  note?: string;
}

export interface HandoffManagerOptions {
  maxConcurrent?: number;
  pollIntervalMs?: number;
  initialFrameFallbackMs?: number;
  webhookTimeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export interface HandoffLifecycleHost {
  readonly config: PilotConfig;
  resolveTab(opts?: {
    tabId?: string;
    mcpSessionId?: string;
    mode?: BrowserMode;
  }): Promise<TabController>;
  getTab(targetId: string): TabController | undefined;
  inhibitIdle(key: string): void;
  releaseIdle(key: string): void;
  touchActivity(): void;
}

export class HandoffError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string
  ) {
    super(message);
    this.name = "HandoffError";
  }
}

interface InternalHandoffSession {
  id: string;
  tab: TabController;
  tabId: string;
  url: string;
  title: string;
  domain: string;
  reason: string;
  status: HandoffStatus;
  viewport: HandoffViewport;
  captchaRect: CaptchaRect | null;
  createdAt: number;
  expiresAt: number;
  timedOutWait: boolean;
  quality: number;
  maxWidth: number;
  note?: string;
  seq: number;
  latestFrame: HandoffFrame | null;
  pressedButtons: number;
  listeners: Set<HandoffStreamListener>;
  waiters: Set<(res: HandoffWaitResult) => void>;
  unsubs: Array<() => void>;
  expiryTimer?: ReturnType<typeof setTimeout>;
  pollTimer?: ReturnType<typeof setInterval>;
  fallbackFrameTimer?: ReturnType<typeof setTimeout>;
  navRefreshTimer?: ReturnType<typeof setTimeout>;
  inputQueue: Promise<unknown>;
  refreshing: boolean;
  endedAt?: number;
}

const DEFAULT_TIMEOUT_SEC = 300;
const MAX_TIMEOUT_SEC = 900;
const MIN_TIMEOUT_SEC = 0.05; // Allows fast deterministic expiry tests while rejecting <= 0
const DEFAULT_QUALITY = 75;
const DEFAULT_MAX_WIDTH = 1280;
const DEFAULT_VIEWPORT: HandoffViewport = { width: 1280, height: 800 };
const MAX_RETAINED_ENDED_SESSIONS = 32;
const MAX_EVENTS_PER_BATCH = 100;
const MAX_TEXT_LENGTH = 16_384;

const PAGE_METADATA_AND_CAPTCHA_SCRIPT = `(() => {
  const selectors = [
    'iframe[src*="recaptcha"]',
    'iframe[src*="hcaptcha"]',
    'iframe[src*="challenges.cloudflare.com"]',
    'iframe[src*="turnstile"]',
    '.g-recaptcha',
    '.cf-turnstile',
    '.h-captcha'
  ];

  const roots = [document];
  const visited = new Set();
  for (let i = 0; i < roots.length && roots.length < 32; i++) {
    const r = roots[i];
    if (!r || visited.has(r)) continue;
    visited.add(r);
    try {
      const all = r.querySelectorAll('*');
      for (let j = 0; j < all.length && roots.length < 32; j++) {
        if (all[j].shadowRoot) roots.push(all[j].shadowRoot);
      }
    } catch {}
  }

  let best = null;
  let bestArea = 0;

  for (const root of roots) {
    for (const sel of selectors) {
      let nodes;
      try {
        nodes = root.querySelectorAll(sel);
      } catch {
        continue;
      }
      for (const el of nodes) {
        const rect = el.getBoundingClientRect();
        if (!rect || rect.width < 20 || rect.height < 20) continue;
        const st = window.getComputedStyle(el);
        if (st.display === 'none' || st.visibility === 'hidden' || Number(st.opacity) === 0) continue;
        const area = rect.width * rect.height;
        if (area > bestArea) {
          bestArea = area;
          best = {
            x: Math.round(rect.x),
            y: Math.round(rect.y),
            width: Math.round(rect.width),
            height: Math.round(rect.height)
          };
        }
      }
    }
  }

  const vw = Math.round(window.innerWidth || (document.documentElement && document.documentElement.clientWidth) || 0);
  const vh = Math.round(window.innerHeight || (document.documentElement && document.documentElement.clientHeight) || 0);

  return {
    url: typeof location !== 'undefined' ? (location.href || '') : '',
    title: typeof document !== 'undefined' ? (document.title || '') : '',
    viewport: vw > 0 && vh > 0 ? { width: vw, height: vh } : null,
    captcha_rect: best
  };
})()`;

export function extractDomain(url: string): string {
  if (!url) return "";
  try {
    const parsed = new URL(url);
    return parsed.hostname || "";
  } catch {
    return "";
  }
}

/**
 * Returns true when URL origin (scheme + host + port) or pathname changed materially.
 */
export function hasMaterialUrlChange(prevUrl: string, nextUrl: string): boolean {
  if (!nextUrl || prevUrl === nextUrl) return false;
  try {
    const a = new URL(prevUrl);
    const b = new URL(nextUrl);
    return a.origin !== b.origin || a.pathname !== b.pathname;
  } catch {
    return prevUrl !== nextUrl;
  }
}

function rectsEqual(a: CaptchaRect | null, b: CaptchaRect | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

function normalizeCaptchaRect(raw: unknown): CaptchaRect | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const x = Number(r.x);
  const y = Number(r.y);
  const width = Number(r.width);
  const height = Number(r.height);
  if (
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return null;
  }
  return {
    x: Math.round(x),
    y: Math.round(y),
    width: Math.round(width),
    height: Math.round(height),
  };
}

/**
 * Parse pixel width/height from a base64 JPEG header (SOF0/SOF1/SOF2).
 * Zero dependencies; inspects only the leading bytes.
 */
export function parseJpegDimensions(b64: string): { width: number; height: number } | null {
  if (!b64 || b64.length < 16) return null;
  // First ~64KB of decoded bytes is more than enough for JPEG SOF markers
  const sliceLen = Math.min(b64.length, 88_000);
  const alignedLen = sliceLen - (sliceLen % 4);
  if (alignedLen < 8) return null;

  let buf: Buffer;
  try {
    buf = Buffer.from(b64.slice(0, alignedLen), "base64");
  } catch {
    return null;
  }

  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) {
    return null;
  }

  let offset = 2;
  while (offset + 4 < buf.length) {
    if (buf[offset] !== 0xff) {
      offset++;
      continue;
    }
    // Skip padding 0xFF bytes
    while (offset < buf.length && buf[offset] === 0xff) offset++;
    if (offset >= buf.length) break;

    const marker = buf[offset]!;
    offset++;

    // Standalone markers without length
    if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      continue;
    }

    if (offset + 2 > buf.length) break;
    const segLen = (buf[offset]! << 8) | buf[offset + 1]!;
    if (segLen < 2) break;

    // SOF0, SOF1, SOF2, SOF3 (baseline / progressive / extended)
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2 || marker === 0xc3) {
      if (offset + 7 <= buf.length) {
        const height = (buf[offset + 3]! << 8) | buf[offset + 4]!;
        const width = (buf[offset + 5]! << 8) | buf[offset + 6]!;
        if (width > 0 && height > 0) {
          return { width, height };
        }
      }
      return null;
    }

    offset += segLen;
  }
  return null;
}

function buttonToMask(button: MouseButton | "none"): number {
  if (button === "left") return 1;
  if (button === "right") return 2;
  if (button === "middle") return 4;
  return 0;
}

function isValidMouseButton(v: unknown): v is MouseButton {
  return v === "left" || v === "right" || v === "middle";
}

function isFiniteCoord(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v) && v >= -100_000 && v <= 100_000;
}

/**
 * Validates and normalizes an incoming input event without EVER echoing secret text/keys in errors.
 */
export function validateHandoffInputEvent(raw: unknown): HandoffInputEvent {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new HandoffError(400, "Invalid input event object");
  }
  const ev = raw as Record<string, unknown>;
  const type = ev.type;
  if (typeof type !== "string") {
    throw new HandoffError(400, "Input event missing type");
  }

  switch (type) {
    case "click":
    case "mousedown":
    case "mouseup": {
      if (!isFiniteCoord(ev.x) || !isFiniteCoord(ev.y)) {
        throw new HandoffError(400, `Input event "${type}" requires finite x and y coordinates`);
      }
      const button: MouseButton = ev.button === undefined ? "left" : isValidMouseButton(ev.button) ? ev.button : (() => {
        throw new HandoffError(400, `Input event "${type}" has invalid button`);
      })();
      let clickCount = 1;
      if (ev.clickCount !== undefined) {
        if (typeof ev.clickCount !== "number" || !Number.isFinite(ev.clickCount)) {
          throw new HandoffError(400, `Input event "${type}" has invalid clickCount`);
        }
        clickCount = Math.max(1, Math.min(3, Math.trunc(ev.clickCount)));
      }
      return {
        type,
        x: Math.round(ev.x),
        y: Math.round(ev.y),
        button,
        clickCount,
        modifiers: ev.modifiers as KeyModifierInput | undefined,
      };
    }

    case "mousemove": {
      if (!isFiniteCoord(ev.x) || !isFiniteCoord(ev.y)) {
        throw new HandoffError(400, 'Input event "mousemove" requires finite x and y coordinates');
      }
      let button: MouseButton | "none" | undefined;
      if (ev.button !== undefined) {
        if (ev.button === "none" || isValidMouseButton(ev.button)) {
          button = ev.button;
        } else {
          throw new HandoffError(400, 'Input event "mousemove" has invalid button');
        }
      }
      let buttons: number | undefined;
      if (ev.buttons !== undefined) {
        if (typeof ev.buttons !== "number" || !Number.isFinite(ev.buttons) || ev.buttons < 0) {
          throw new HandoffError(400, 'Input event "mousemove" has invalid buttons bitmask');
        }
        buttons = Math.trunc(ev.buttons) & 0x1f;
      }
      return {
        type: "mousemove",
        x: Math.round(ev.x),
        y: Math.round(ev.y),
        button,
        buttons,
        modifiers: ev.modifiers as KeyModifierInput | undefined,
      };
    }

    case "wheel": {
      if (!isFiniteCoord(ev.x) || !isFiniteCoord(ev.y)) {
        throw new HandoffError(400, 'Input event "wheel" requires finite x and y coordinates');
      }
      const deltaX = ev.deltaX === undefined ? 0 : ev.deltaX;
      const deltaY = ev.deltaY === undefined ? 0 : ev.deltaY;
      if (typeof deltaX !== "number" || !Number.isFinite(deltaX) || typeof deltaY !== "number" || !Number.isFinite(deltaY)) {
        throw new HandoffError(400, 'Input event "wheel" requires finite deltaX and deltaY');
      }
      return {
        type: "wheel",
        x: Math.round(ev.x),
        y: Math.round(ev.y),
        deltaX,
        deltaY,
        modifiers: ev.modifiers as KeyModifierInput | undefined,
      };
    }

    case "text": {
      if (typeof ev.text !== "string") {
        throw new HandoffError(400, 'Input event "text" requires a string payload');
      }
      if (ev.text.length > MAX_TEXT_LENGTH) {
        throw new HandoffError(400, `Input event "text" exceeds maximum length (${MAX_TEXT_LENGTH})`);
      }
      return { type: "text", text: ev.text };
    }

    case "key": {
      if (typeof ev.key !== "string" || ev.key.length === 0 || ev.key.length > 64) {
        throw new HandoffError(400, 'Input event "key" requires a non-empty key string');
      }
      const code = typeof ev.code === "string" && ev.code.length <= 64 ? ev.code : undefined;
      return {
        type: "key",
        key: ev.key,
        code,
        modifiers: ev.modifiers as KeyModifierInput | undefined,
      };
    }

    case "back":
      return { type: "back" };

    case "forward":
      return { type: "forward" };

    case "reload":
      return { type: "reload", ignoreCache: Boolean(ev.ignoreCache) };

    default:
      throw new HandoffError(400, "Unsupported input event type");
  }
}

export class HandoffManager {
  private readonly sessions = new Map<string, InternalHandoffSession>();
  private readonly activeByTab = new Map<string, string>(); // tabId -> sessionId
  private readonly maxConcurrent: number;
  private readonly pollIntervalMs: number;
  private readonly initialFrameFallbackMs: number;
  private readonly webhookTimeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly pendingWebhooks = new Set<Promise<void>>();

  constructor(
    private readonly host: HandoffLifecycleHost,
    opts: HandoffManagerOptions = {}
  ) {
    this.maxConcurrent = opts.maxConcurrent ?? 4;
    this.pollIntervalMs = opts.pollIntervalMs ?? 2000;
    this.initialFrameFallbackMs = opts.initialFrameFallbackMs ?? 250;
    this.webhookTimeoutMs = opts.webhookTimeoutMs ?? 3000;
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  get activeCount(): number {
    return this.activeByTab.size;
  }

  hasActiveForTab(tabId: string): boolean {
    return this.activeByTab.has(tabId);
  }

  getListenerCount(id: string): number {
    return this.sessions.get(id)?.listeners.size ?? 0;
  }

  /**
   * Lists currently active handoff sessions (or all retained sessions if includeEnded=true).
   */
  list(includeEnded = false): HandoffSessionSummary[] {
    const out: HandoffSessionSummary[] = [];
    for (const session of this.sessions.values()) {
      if (includeEnded || session.status === "active") {
        out.push(this.toSummary(session));
      }
    }
    return out;
  }

  get(id: string): HandoffSessionSummary | undefined {
    const session = this.sessions.get(id);
    return session ? this.toSummary(session) : undefined;
  }

  getLatestFrame(id: string): HandoffFrame | null {
    return this.sessions.get(id)?.latestFrame ?? null;
  }

  async start(opts: HandoffStartOptions = {}): Promise<HandoffSessionSummary> {
    this.host.touchActivity();

    const timeoutSec = this.parseTimeoutSec(opts.timeoutSec);
    const quality = this.parseQuality(opts.quality);
    const maxWidth = this.parseMaxWidth(opts.maxWidth);
    const reason =
      typeof opts.reason === "string" && opts.reason.trim().length > 0
        ? opts.reason.trim().slice(0, 300)
        : "Human assistance required";

    const tab = await this.host.resolveTab({
      tabId: opts.tabId,
      mcpSessionId: opts.mcpSessionId,
      mode: opts.mode,
    });

    // Enforce 1 active session per tab_id (clean reuse if still live)
    const existingId = this.activeByTab.get(tab.targetId);
    if (existingId) {
      const existing = this.sessions.get(existingId);
      if (existing && existing.status === "active" && !existing.tab.isDisposed) {
        const reasonChanged = opts.reason !== undefined && reason !== existing.reason;
        const streamParamsChanged =
          (opts.quality !== undefined && quality !== existing.quality) ||
          (opts.maxWidth !== undefined && maxWidth !== existing.maxWidth);

        if (opts.reason !== undefined) existing.reason = reason;
        existing.timedOutWait = false;
        existing.expiresAt = Date.now() + Math.round(timeoutSec * 1000);
        this.scheduleExpiry(existing, timeoutSec * 1000);

        if (streamParamsChanged) {
          existing.quality = quality;
          existing.maxWidth = maxWidth;
          await existing.tab.session
            .send("Page.stopScreencast", {}, 3000)
            .catch(() => {});
          await existing.tab.session.send("Page.startScreencast", {
            format: "jpeg",
            quality: existing.quality,
            maxWidth: existing.maxWidth,
            everyNthFrame: 1,
          });
        }

        await this.refreshMetadata(existing, false);
        const summary = this.toSummary(existing);
        this.emitState(existing, summary);
        if (reasonChanged) {
          this.fireWebhook("updated", summary);
        }
        return summary;
      }
      // Existing session was stale/disposed — clean up before creating new one
      if (existing) {
        await this.finishSession(existing, "cancelled", "Replaced stale session", false);
      } else {
        this.activeByTab.delete(tab.targetId);
      }
    }

    if (this.activeByTab.size >= this.maxConcurrent) {
      throw new HandoffError(
        429,
        `Maximum concurrent handoff sessions (${this.maxConcurrent}) reached`
      );
    }

    const id = `ho_${randomBytes(8).toString("hex")}`;
    const now = Date.now();
    const initialUrl = tab.url || "about:blank";

    const session: InternalHandoffSession = {
      id,
      tab,
      tabId: tab.targetId,
      url: initialUrl,
      title: tab.title || "",
      domain: extractDomain(initialUrl),
      reason,
      status: "active",
      viewport: { ...DEFAULT_VIEWPORT },
      captchaRect: null,
      createdAt: now,
      expiresAt: now + Math.round(timeoutSec * 1000),
      timedOutWait: false,
      quality,
      maxWidth,
      seq: 0,
      latestFrame: null,
      pressedButtons: 0,
      listeners: new Set(),
      waiters: new Set(),
      unsubs: [],
      inputQueue: Promise.resolve(),
      refreshing: false,
    };

    this.sessions.set(id, session);
    this.activeByTab.set(tab.targetId, id);
    this.host.inhibitIdle(id);

    try {
      // Best-effort initial viewport + metadata + captcha_rect (zero Runtime.enable)
      await this.readInitialLayoutViewport(session);
      await this.refreshMetadata(session, false);

      // Subscribe to screencast frames and navigation events BEFORE starting screencast
      this.attachSessionListeners(session);

      await tab.session.send("Page.startScreencast", {
        format: "jpeg",
        quality: session.quality,
        maxWidth: session.maxWidth,
        everyNthFrame: 1,
      });

      this.scheduleExpiry(session, timeoutSec * 1000);
      this.startMetadataPolling(session);
      this.scheduleInitialFrameFallback(session);
    } catch (err) {
      this.cleanupSessionResources(session);
      this.sessions.delete(id);
      this.activeByTab.delete(tab.targetId);
      this.host.releaseIdle(id);
      throw err;
    }

    const summary = this.toSummary(session);
    this.fireWebhook("created", summary);
    return summary;
  }

  subscribe(id: string, listener: HandoffStreamListener): () => void {
    const session = this.sessions.get(id);
    if (!session) {
      throw new HandoffError(404, `Handoff session not found: ${id}`);
    }

    // Immediately deliver current state and latest buffered frame
    try {
      listener.onState(this.toSummary(session));
      if (session.latestFrame) {
        listener.onFrame(session.latestFrame);
      }
    } catch {
      return () => {};
    }

    if (session.status !== "active") {
      try {
        listener.onClose?.();
      } catch {
        // ignore
      }
      return () => {};
    }

    session.listeners.add(listener);
    return () => {
      session.listeners.delete(listener);
    };
  }

  async dispatchInput(
    id: string,
    eventsInput: HandoffInputEvent | HandoffInputEvent[] | unknown
  ): Promise<void> {
    const session = this.sessions.get(id);
    if (!session) {
      throw new HandoffError(404, `Handoff session not found: ${id}`);
    }
    if (session.status !== "active") {
      throw new HandoffError(409, `Handoff session is not active (status=${session.status})`);
    }
    if (session.tab.isDisposed) {
      await this.finishSession(session, "cancelled", "Target tab closed", true);
      throw new HandoffError(409, "Target tab is closed");
    }

    const rawList = Array.isArray(eventsInput) ? eventsInput : [eventsInput];
    if (rawList.length === 0) {
      throw new HandoffError(400, "No input events provided");
    }
    if (rawList.length > MAX_EVENTS_PER_BATCH) {
      throw new HandoffError(400, `Too many input events in one request (max ${MAX_EVENTS_PER_BATCH})`);
    }

    // Validate all events before dispatching any (never echoes text/key secrets)
    const validated = rawList.map((raw) => validateHandoffInputEvent(raw));
    this.host.touchActivity();

    const run = async (): Promise<void> => {
      if (session.status !== "active" || session.tab.isDisposed) {
        throw new HandoffError(409, `Handoff session is not active (status=${session.status})`);
      }
      for (const ev of validated) {
        await this.executeSingleInput(session, ev);
      }
    };

    const next = session.inputQueue.then(run, run);
    session.inputQueue = next.catch(() => {});
    return next;
  }

  async complete(
    id: string,
    status: "done" | "cancelled",
    note?: string
  ): Promise<HandoffSessionSummary> {
    if (status !== "done" && status !== "cancelled") {
      throw new HandoffError(400, 'Complete status must be "done" or "cancelled"');
    }
    const session = this.sessions.get(id);
    if (!session) {
      throw new HandoffError(404, `Handoff session not found: ${id}`);
    }
    if (session.status !== "active") {
      return this.toSummary(session);
    }

    const cleanNote =
      typeof note === "string" && note.trim().length > 0 ? note.trim().slice(0, 500) : undefined;
    return this.finishSession(session, status, cleanNote, true);
  }

  async waitForCompletion(id: string, waitMs: number): Promise<HandoffWaitResult> {
    const session = this.sessions.get(id);
    if (!session) {
      throw new HandoffError(404, `Handoff session not found: ${id}`);
    }
    if (session.status !== "active") {
      return { completed: true, summary: this.toSummary(session), note: session.note };
    }

    if (waitMs <= 0) {
      this.markTimedOutWait(session);
      return { completed: false, summary: this.toSummary(session) };
    }

    return new Promise<HandoffWaitResult>((resolve) => {
      let settled = false;
      const onFinish = (res: HandoffWaitResult) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        session.waiters.delete(onFinish);
        resolve(res);
      };

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        session.waiters.delete(onFinish);
        if (session.status === "active") {
          this.markTimedOutWait(session);
          resolve({ completed: false, summary: this.toSummary(session) });
        } else {
          resolve({ completed: true, summary: this.toSummary(session), note: session.note });
        }
      }, waitMs);
      timer.unref();

      session.waiters.add(onFinish);
    });
  }

  async handleTabClosed(targetId: string): Promise<void> {
    const id = this.activeByTab.get(targetId);
    if (!id) return;
    const session = this.sessions.get(id);
    if (!session || session.status !== "active") {
      this.activeByTab.delete(targetId);
      return;
    }
    await this.finishSession(session, "cancelled", "Tab closed", true);
  }

  async handleBrowserDisconnected(): Promise<void> {
    const activeIds = [...this.activeByTab.values()];
    for (const id of activeIds) {
      const session = this.sessions.get(id);
      if (session && session.status === "active") {
        await this.finishSession(session, "cancelled", "Browser disconnected", true);
      }
    }
  }

  async disposeAll(): Promise<void> {
    const activeIds = [...this.activeByTab.values()];
    for (const id of activeIds) {
      const session = this.sessions.get(id);
      if (session && session.status === "active") {
        await this.finishSession(session, "cancelled", "Daemon shutting down", false);
      }
    }
    this.activeByTab.clear();
  }

  /** @internal await in-flight fire-and-forget webhooks (useful in tests) */
  async flushWebhooks(): Promise<void> {
    if (this.pendingWebhooks.size === 0) return;
    await Promise.allSettled([...this.pendingWebhooks]);
  }

  private markTimedOutWait(session: InternalHandoffSession): void {
    if (session.status !== "active") return;
    if (!session.timedOutWait) {
      session.timedOutWait = true;
      this.emitState(session, this.toSummary(session));
    }
  }

  private parseTimeoutSec(value: number | undefined): number {
    if (value === undefined) return DEFAULT_TIMEOUT_SEC;
    if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
      throw new HandoffError(400, "timeout_sec must be a positive number");
    }
    return Math.max(MIN_TIMEOUT_SEC, Math.min(MAX_TIMEOUT_SEC, value));
  }

  private parseQuality(value: number | undefined): number {
    if (value === undefined) return DEFAULT_QUALITY;
    if (typeof value !== "number" || !Number.isFinite(value)) {
      throw new HandoffError(400, "quality must be a number");
    }
    return Math.max(10, Math.min(100, Math.round(value)));
  }

  private parseMaxWidth(value: number | undefined): number {
    if (value === undefined) return DEFAULT_MAX_WIDTH;
    if (typeof value !== "number" || !Number.isFinite(value)) {
      throw new HandoffError(400, "max_width must be a number");
    }
    return Math.max(320, Math.min(3840, Math.round(value)));
  }

  private toSummary(session: InternalHandoffSession): HandoffSessionSummary {
    return {
      id: session.id,
      tab_id: session.tabId,
      url: session.url,
      title: session.title,
      domain: session.domain,
      reason: session.reason,
      status: session.status,
      viewport: { width: session.viewport.width, height: session.viewport.height },
      captcha_rect: session.captchaRect ? { ...session.captchaRect } : null,
      created_at: session.createdAt,
      expires_at: session.expiresAt,
      timed_out_wait: session.timedOutWait,
    };
  }

  private attachSessionListeners(session: InternalHandoffSession): void {
    const cdpSession = session.tab.session;

    // Screencast frames: ACK immediately, update viewport, store latest, fan out to SSE
    session.unsubs.push(
      cdpSession.on("Page.screencastFrame", (params) => {
        if (session.status !== "active") return;

        const frameSessionId = params.sessionId;
        if (typeof frameSessionId === "number") {
          cdpSession
            .send("Page.screencastFrameAck", { sessionId: frameSessionId }, 3000)
            .catch(() => {});
        }

        const data = typeof params.data === "string" ? params.data : "";
        if (!data) return;

        if (session.fallbackFrameTimer) {
          clearTimeout(session.fallbackFrameTimer);
          session.fallbackFrameTimer = undefined;
        }

        const meta = (params.metadata ?? {}) as {
          deviceWidth?: number;
          deviceHeight?: number;
          timestamp?: number;
        };

        const deviceWidth =
          typeof meta.deviceWidth === "number" && meta.deviceWidth > 0
            ? Math.round(meta.deviceWidth)
            : session.viewport.width;
        const deviceHeight =
          typeof meta.deviceHeight === "number" && meta.deviceHeight > 0
            ? Math.round(meta.deviceHeight)
            : session.viewport.height;

        const viewportChanged =
          deviceWidth > 0 &&
          deviceHeight > 0 &&
          (deviceWidth !== session.viewport.width || deviceHeight !== session.viewport.height);
        if (viewportChanged) {
          session.viewport = { width: deviceWidth, height: deviceHeight };
        }

        const jpegDims = parseJpegDimensions(data);
        let width = jpegDims?.width ?? deviceWidth;
        let height = jpegDims?.height ?? deviceHeight;
        if (!jpegDims && width > session.maxWidth && width > 0) {
          const scale = session.maxWidth / width;
          width = session.maxWidth;
          height = Math.max(1, Math.round(height * scale));
        }

        let timestampMs = Date.now();
        if (typeof meta.timestamp === "number" && Number.isFinite(meta.timestamp) && meta.timestamp > 0) {
          timestampMs = meta.timestamp < 1e12 ? Math.round(meta.timestamp * 1000) : Math.round(meta.timestamp);
        }

        const frame: HandoffFrame = {
          seq: ++session.seq,
          b64: data,
          width,
          height,
          device_width: deviceWidth,
          device_height: deviceHeight,
          timestamp_ms: timestampMs,
        };
        session.latestFrame = frame;

        if (viewportChanged) {
          this.emitState(session, this.toSummary(session));
        }
        this.emitFrame(session, frame);
      })
    );

    // Track main-frame navigations for immediate URL/domain + state/webhook updates
    session.unsubs.push(
      cdpSession.on("Page.frameNavigated", (params) => {
        if (session.status !== "active") return;
        const frame = params.frame as { parentId?: string; url?: string } | undefined;
        if (!frame || frame.parentId || !frame.url) return;
        this.applyObservedUrl(session, frame.url);
        this.scheduleNavRefresh(session, 200);
      })
    );

    session.unsubs.push(
      cdpSession.on("Page.navigatedWithinDocument", (params) => {
        if (session.status !== "active") return;
        const url = typeof params.url === "string" ? params.url : "";
        if (url) {
          this.applyObservedUrl(session, url);
        }
        this.scheduleNavRefresh(session, 150);
      })
    );

    session.unsubs.push(
      cdpSession.on("Page.loadEventFired", () => {
        if (session.status !== "active") return;
        this.scheduleNavRefresh(session, 150);
      })
    );
  }

  private applyObservedUrl(session: InternalHandoffSession, nextUrl: string): void {
    if (!nextUrl || nextUrl === session.url) return;
    const prevUrl = session.url;
    session.url = nextUrl;
    session.domain = extractDomain(nextUrl);
    session.tab.url = nextUrl;
    const summary = this.toSummary(session);
    this.emitState(session, summary);
    if (hasMaterialUrlChange(prevUrl, nextUrl)) {
      this.fireWebhook("updated", summary);
    }
  }

  private scheduleNavRefresh(session: InternalHandoffSession, delayMs: number): void {
    if (session.navRefreshTimer) clearTimeout(session.navRefreshTimer);
    session.navRefreshTimer = setTimeout(() => {
      session.navRefreshTimer = undefined;
      if (session.status === "active") {
        void this.refreshMetadata(session, true);
      }
    }, delayMs);
    session.navRefreshTimer.unref();
  }

  private scheduleExpiry(session: InternalHandoffSession, timeoutMs: number): void {
    if (session.expiryTimer) clearTimeout(session.expiryTimer);
    session.expiryTimer = setTimeout(() => {
      session.expiryTimer = undefined;
      if (session.status === "active") {
        void this.finishSession(session, "expired", "Handoff session expired", true);
      }
    }, Math.max(10, Math.round(timeoutMs)));
    session.expiryTimer.unref();
  }

  private startMetadataPolling(session: InternalHandoffSession): void {
    if (this.pollIntervalMs <= 0) return;
    if (session.pollTimer) clearInterval(session.pollTimer);
    session.pollTimer = setInterval(() => {
      if (session.status !== "active") return;
      void this.refreshMetadata(session, true);
    }, this.pollIntervalMs);
    session.pollTimer.unref();
  }

  private scheduleInitialFrameFallback(session: InternalHandoffSession): void {
    if (this.initialFrameFallbackMs <= 0) return;
    session.fallbackFrameTimer = setTimeout(() => {
      session.fallbackFrameTimer = undefined;
      if (session.status !== "active" || session.latestFrame || session.tab.isDisposed) return;
      void this.captureInitialFallbackFrame(session);
    }, this.initialFrameFallbackMs);
    session.fallbackFrameTimer.unref();
  }

  private async captureInitialFallbackFrame(session: InternalHandoffSession): Promise<void> {
    try {
      const shot = await session.tab.session.send<{ data?: string }>(
        "Page.captureScreenshot",
        { format: "jpeg", quality: session.quality },
        4000
      );
      if (session.status !== "active" || session.latestFrame || !shot.data) return;
      const dims = parseJpegDimensions(shot.data);
      const deviceWidth = session.viewport.width;
      const deviceHeight = session.viewport.height;
      const frame: HandoffFrame = {
        seq: ++session.seq,
        b64: shot.data,
        width: dims?.width ?? deviceWidth,
        height: dims?.height ?? deviceHeight,
        device_width: deviceWidth,
        device_height: deviceHeight,
        timestamp_ms: Date.now(),
      };
      session.latestFrame = frame;
      this.emitFrame(session, frame);
    } catch {
      // Best-effort fallback only
    }
  }

  private async readInitialLayoutViewport(session: InternalHandoffSession): Promise<void> {
    try {
      const metrics = await session.tab.session.send<{
        cssLayoutViewport?: { clientWidth?: number; clientHeight?: number };
        layoutViewport?: { clientWidth?: number; clientHeight?: number };
      }>("Page.getLayoutMetrics", {}, 2500);
      const vp = metrics.cssLayoutViewport ?? metrics.layoutViewport;
      if (vp && typeof vp.clientWidth === "number" && vp.clientWidth > 0 && typeof vp.clientHeight === "number" && vp.clientHeight > 0) {
        session.viewport = {
          width: Math.round(vp.clientWidth),
          height: Math.round(vp.clientHeight),
        };
      }
    } catch {
      // keep default viewport
    }
  }

  /**
   * Refreshes URL, title, viewport, and captcha_rect using stealth isolated-world eval
   * (strictly zero Runtime.enable).
   */
  private async refreshMetadata(
    session: InternalHandoffSession,
    emitOnChange: boolean
  ): Promise<void> {
    if (session.status !== "active" || session.tab.isDisposed || session.refreshing) return;
    session.refreshing = true;
    try {
      const raw = await session.tab.isolated.evaluate<{
        url?: string;
        title?: string;
        viewport?: { width?: number; height?: number } | null;
        captcha_rect?: unknown;
      }>(PAGE_METADATA_AND_CAPTCHA_SCRIPT, { timeoutMs: 2500, awaitPromise: false });

      if (session.status !== "active" || !raw || typeof raw !== "object") return;

      const prevUrl = session.url;
      const prevTitle = session.title;
      const prevRect = session.captchaRect;
      const prevVp = session.viewport;

      const nextUrl = typeof raw.url === "string" && raw.url.length > 0 ? raw.url : session.url;
      const nextTitle = typeof raw.title === "string" ? raw.title : session.title;
      const nextRect = normalizeCaptchaRect(raw.captcha_rect);

      let nextVp = prevVp;
      if (
        raw.viewport &&
        typeof raw.viewport.width === "number" &&
        raw.viewport.width > 0 &&
        typeof raw.viewport.height === "number" &&
        raw.viewport.height > 0
      ) {
        nextVp = {
          width: Math.round(raw.viewport.width),
          height: Math.round(raw.viewport.height),
        };
      }

      session.url = nextUrl;
      session.domain = extractDomain(nextUrl);
      session.title = nextTitle;
      session.captchaRect = nextRect;
      session.viewport = nextVp;
      session.tab.url = nextUrl;
      session.tab.title = nextTitle;

      const changed =
        nextUrl !== prevUrl ||
        nextTitle !== prevTitle ||
        !rectsEqual(prevRect, nextRect) ||
        nextVp.width !== prevVp.width ||
        nextVp.height !== prevVp.height;

      if (emitOnChange && changed) {
        const summary = this.toSummary(session);
        this.emitState(session, summary);
        if (hasMaterialUrlChange(prevUrl, nextUrl)) {
          this.fireWebhook("updated", summary);
        }
      }
    } catch {
      // Best-effort only — page may be mid-navigation or mock transport may not mock isolated eval
    } finally {
      session.refreshing = false;
    }
  }

  private async executeSingleInput(
    session: InternalHandoffSession,
    ev: HandoffInputEvent
  ): Promise<void> {
    const cdp = session.tab.session;

    switch (ev.type) {
      case "click": {
        const button = ev.button ?? "left";
        const mask = buttonToMask(button);
        const clickCount = ev.clickCount ?? 1;
        const modifiers = parseKeyModifiers(ev.modifiers);

        await cdp.send("Input.dispatchMouseEvent", {
          type: "mouseMoved",
          x: ev.x,
          y: ev.y,
          button: "none",
          buttons: session.pressedButtons,
          modifiers,
        });

        for (let i = 1; i <= clickCount; i++) {
          await cdp.send("Input.dispatchMouseEvent", {
            type: "mousePressed",
            x: ev.x,
            y: ev.y,
            button,
            buttons: session.pressedButtons | mask,
            clickCount: i,
            modifiers,
          });
          await cdp.send("Input.dispatchMouseEvent", {
            type: "mouseReleased",
            x: ev.x,
            y: ev.y,
            button,
            buttons: session.pressedButtons,
            clickCount: i,
            modifiers,
          });
        }
        return;
      }

      case "mousedown": {
        const button = ev.button ?? "left";
        const mask = buttonToMask(button);
        const modifiers = parseKeyModifiers(ev.modifiers);
        session.pressedButtons |= mask;
        await cdp.send("Input.dispatchMouseEvent", {
          type: "mousePressed",
          x: ev.x,
          y: ev.y,
          button,
          buttons: session.pressedButtons,
          clickCount: ev.clickCount ?? 1,
          modifiers,
        });
        return;
      }

      case "mousemove": {
        const modifiers = parseKeyModifiers(ev.modifiers);
        const buttons = ev.buttons !== undefined ? ev.buttons : session.pressedButtons;
        const button =
          ev.button ??
          (buttons & 1 ? "left" : buttons & 2 ? "right" : buttons & 4 ? "middle" : "none");
        await cdp.send("Input.dispatchMouseEvent", {
          type: "mouseMoved",
          x: ev.x,
          y: ev.y,
          button,
          buttons,
          modifiers,
        });
        return;
      }

      case "mouseup": {
        const button = ev.button ?? "left";
        const mask = buttonToMask(button);
        const modifiers = parseKeyModifiers(ev.modifiers);
        session.pressedButtons &= ~mask;
        await cdp.send("Input.dispatchMouseEvent", {
          type: "mouseReleased",
          x: ev.x,
          y: ev.y,
          button,
          buttons: session.pressedButtons,
          clickCount: ev.clickCount ?? 1,
          modifiers,
        });
        return;
      }

      case "wheel": {
        const modifiers = parseKeyModifiers(ev.modifiers);
        await cdp.send("Input.dispatchMouseEvent", {
          type: "mouseWheel",
          x: ev.x,
          y: ev.y,
          deltaX: ev.deltaX ?? 0,
          deltaY: ev.deltaY ?? 0,
          modifiers,
        });
        return;
      }

      case "text": {
        // Privacy invariant: NEVER log or persist ev.text!
        if (ev.text.length === 0) return;
        await cdp.send("Input.insertText", { text: ev.text });
        return;
      }

      case "key": {
        // Privacy invariant: NEVER log or persist ev.key!
        await dispatchRemoteKey(cdp, ev.key, {
          code: ev.code,
          modifiers: ev.modifiers,
        });
        return;
      }

      case "back":
      case "forward": {
        const hist = await cdp.send<{
          currentIndex?: number;
          entries?: Array<{ id: number; url?: string }>;
        }>("Page.getNavigationHistory", {}, 5000);
        const idx = typeof hist.currentIndex === "number" ? hist.currentIndex : -1;
        const entries = Array.isArray(hist.entries) ? hist.entries : [];
        const target = entries[ev.type === "back" ? idx - 1 : idx + 1];
        if (!target) return;
        await cdp.send("Page.navigateToHistoryEntry", { entryId: target.id }, 8000);
        this.scheduleNavRefresh(session, 250);
        return;
      }

      case "reload": {
        await cdp.send("Page.reload", { ignoreCache: Boolean(ev.ignoreCache) }, 8000);
        this.scheduleNavRefresh(session, 250);
        return;
      }
    }
  }

  private async finishSession(
    session: InternalHandoffSession,
    finalStatus: "done" | "cancelled" | "expired",
    note: string | undefined,
    emitWebhook: boolean
  ): Promise<HandoffSessionSummary> {
    if (session.status !== "active") {
      return this.toSummary(session);
    }

    session.status = finalStatus;
    session.note = note;
    session.endedAt = Date.now();

    if (this.activeByTab.get(session.tabId) === session.id) {
      this.activeByTab.delete(session.tabId);
    }

    this.cleanupSessionResources(session);

    if (!session.tab.isDisposed) {
      await session.tab.session.send("Page.stopScreencast", {}, 3000).catch(() => {});
    }

    this.host.releaseIdle(session.id);

    const summary = this.toSummary(session);

    // Resolve all pending waiters
    const waitResult: HandoffWaitResult = {
      completed: true,
      summary,
      note: session.note,
    };
    for (const waiter of [...session.waiters]) {
      try {
        waiter(waitResult);
      } catch {
        // isolate waiter errors
      }
    }
    session.waiters.clear();

    // Emit final state to SSE listeners and close them cleanly
    this.emitState(session, summary);
    for (const listener of [...session.listeners]) {
      try {
        listener.onClose?.();
      } catch {
        // ignore
      }
    }
    session.listeners.clear();

    if (emitWebhook) {
      const hookEvent: HandoffWebhookEvent =
        finalStatus === "done" ? "completed" : finalStatus;
      this.fireWebhook(hookEvent, summary);
    }

    this.pruneEndedSessions();
    return summary;
  }

  private cleanupSessionResources(session: InternalHandoffSession): void {
    if (session.expiryTimer) {
      clearTimeout(session.expiryTimer);
      session.expiryTimer = undefined;
    }
    if (session.pollTimer) {
      clearInterval(session.pollTimer);
      session.pollTimer = undefined;
    }
    if (session.fallbackFrameTimer) {
      clearTimeout(session.fallbackFrameTimer);
      session.fallbackFrameTimer = undefined;
    }
    if (session.navRefreshTimer) {
      clearTimeout(session.navRefreshTimer);
      session.navRefreshTimer = undefined;
    }
    for (const unsub of session.unsubs) {
      try {
        unsub();
      } catch {
        // ignore
      }
    }
    session.unsubs.length = 0;
  }

  private pruneEndedSessions(): void {
    const ended: InternalHandoffSession[] = [];
    for (const s of this.sessions.values()) {
      if (s.status !== "active") ended.push(s);
    }
    if (ended.length <= MAX_RETAINED_ENDED_SESSIONS) return;
    ended.sort((a, b) => (a.endedAt ?? a.createdAt) - (b.endedAt ?? b.createdAt));
    const toRemove = ended.length - MAX_RETAINED_ENDED_SESSIONS;
    for (let i = 0; i < toRemove; i++) {
      this.sessions.delete(ended[i]!.id);
    }
  }

  private emitState(session: InternalHandoffSession, summary: HandoffSessionSummary): void {
    for (const listener of [...session.listeners]) {
      try {
        listener.onState(summary);
      } catch {
        session.listeners.delete(listener);
      }
    }
  }

  private emitFrame(session: InternalHandoffSession, frame: HandoffFrame): void {
    for (const listener of [...session.listeners]) {
      try {
        listener.onFrame(frame);
      } catch {
        session.listeners.delete(listener);
      }
    }
  }

  private resolveWebhookConfig(): { url?: string; tokenFile?: string; header: string } {
    const cfg = this.host.config;
    const rawUrl = cfg.handoffHookUrl ?? process.env.RAWCDP_HANDOFF_HOOK_URL;
    const rawTokenFile = cfg.handoffHookTokenFile ?? process.env.RAWCDP_HANDOFF_HOOK_TOKEN_FILE;
    const rawHeader =
      cfg.handoffHookHeader ?? process.env.RAWCDP_HANDOFF_HOOK_HEADER ?? "X-PC-Local-Token";
    return {
      url: rawUrl && rawUrl.trim().length > 0 ? rawUrl.trim() : undefined,
      tokenFile:
        rawTokenFile && rawTokenFile.trim().length > 0 ? rawTokenFile.trim() : undefined,
      header: rawHeader.trim() || "X-PC-Local-Token",
    };
  }

  private fireWebhook(event: HandoffWebhookEvent, summary: HandoffSessionSummary): void {
    const { url, tokenFile, header } = this.resolveWebhookConfig();
    if (!url) return;

    const payload: HandoffWebhookPayload = {
      event,
      session: summary,
      timed_out_wait: summary.timed_out_wait,
    };

    const headers: Record<string, string> = {
      "content-type": "application/json",
    };

    if (tokenFile && existsSync(tokenFile)) {
      try {
        const hookToken = readFileSync(tokenFile, "utf8").trim();
        if (hookToken.length > 0) {
          headers[header] = hookToken;
        }
      } catch {
        // Ignore unreadable token file; fire hook without token rather than crashing daemon
      }
    }

    const task = (async () => {
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), this.webhookTimeoutMs);
      timer.unref();
      try {
        await this.fetchImpl(url, {
          method: "POST",
          headers,
          body: JSON.stringify(payload),
          signal: ac.signal,
        });
      } catch {
        // Fire-and-forget: unreachable or timing-out hook must never crash daemon
      } finally {
        clearTimeout(timer);
      }
    })();

    this.pendingWebhooks.add(task);
    void task.finally(() => {
      this.pendingWebhooks.delete(task);
    });
  }
}
