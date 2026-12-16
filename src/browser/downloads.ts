import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, statSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";
import type { CdpClient } from "../cdp/client.ts";
import { safeCompileRegex } from "../page/secret.ts";

export interface DownloadRecord {
  guid: string;
  url: string;
  suggestedFilename: string;
  state: "inProgress" | "completed" | "canceled";
  receivedBytes: number;
  totalBytes: number;
  path?: string;
  sizeBytes?: number;
  sha256?: string;
  startedAt: number;
  completedAt?: number;
}

interface DownloadWaiter {
  pattern?: RegExp;
  sinceMs: number;
  resolve: (rec: DownloadRecord) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * Strip path traversal / separators / control chars from browser-suggested filenames.
 */
export function sanitizeFilename(raw: string): string {
  const base = basename(raw.replace(/\\/g, "/")).replace(/[\x00-\x1f\x7f]/g, "").trim();
  const safe = base.replace(/^\.+/, "").replace(/[/\\:*?"<>|]/g, "_");
  return safe.length > 0 ? safe.slice(0, 200) : "download.bin";
}

function deduplicatePath(dir: string, filename: string): string {
  const safeName = sanitizeFilename(filename);
  const ext = extname(safeName);
  const stem = ext ? safeName.slice(0, -ext.length) : safeName;
  let candidate = join(dir, safeName);
  let i = 1;
  while (existsSync(candidate)) {
    candidate = join(dir, `${stem}-${i}${ext}`);
    i++;
  }
  return candidate;
}

export class DownloadManager {
  private readonly records = new Map<string, DownloadRecord>();
  private readonly waiters = new Set<DownloadWaiter>();
  private readonly unsubs: Array<() => void> = [];
  private readonly downloadDir: string;

  constructor(downloadDir: string) {
    this.downloadDir = resolve(downloadDir);
  }

  get dir(): string {
    return this.downloadDir;
  }

  get hasActiveDownloads(): boolean {
    for (const r of this.records.values()) {
      if (r.state === "inProgress") return true;
    }
    return false;
  }

  list(): DownloadRecord[] {
    return [...this.records.values()].sort((a, b) => b.startedAt - a.startedAt);
  }

  completedSince(sinceMs: number): DownloadRecord[] {
    return [...this.records.values()].filter(
      (r) => r.state === "completed" && (r.completedAt ?? 0) >= sinceMs
    );
  }

  async attach(client: CdpClient): Promise<void> {
    this.detach();
    mkdirSync(this.downloadDir, { recursive: true });

    try {
      await client.send("Browser.setDownloadBehavior", {
        behavior: "allowAndName",
        downloadPath: this.downloadDir,
        eventsEnabled: true,
      });
    } catch {
      // Fallback if older Chromium rejects allowAndName
      try {
        await client.send("Browser.setDownloadBehavior", {
          behavior: "allow",
          downloadPath: this.downloadDir,
          eventsEnabled: true,
        });
      } catch {
        // Ignore if unsupported
      }
    }

    this.unsubs.push(
      client.on("Browser.downloadWillBegin", (params) => {
        const guid = String(params.guid ?? "");
        if (!guid) return;
        const suggestedFilename = sanitizeFilename(
          String(params.suggestedFilename ?? "download.bin")
        );
        const rec: DownloadRecord = {
          guid,
          url: String(params.url ?? ""),
          suggestedFilename,
          state: "inProgress",
          receivedBytes: 0,
          totalBytes: 0,
          startedAt: Date.now(),
        };
        this.records.set(guid, rec);
        this.trimHistory();
      })
    );

    this.unsubs.push(
      client.on("Browser.downloadProgress", (params) => {
        const guid = String(params.guid ?? "");
        const rec = this.records.get(guid);
        if (!rec) return;

        rec.receivedBytes = Number(params.receivedBytes ?? rec.receivedBytes);
        rec.totalBytes = Number(params.totalBytes ?? rec.totalBytes);
        const state = String(params.state ?? "inProgress");

        if (state === "completed") {
          rec.state = "completed";
          rec.completedAt = Date.now();
          this.finalizeFile(rec);
          this.notifyWaiters(rec);
        } else if (state === "canceled") {
          rec.state = "canceled";
          rec.completedAt = Date.now();
          this.notifyWaiters(rec);
        }
      })
    );
  }

  detach(): void {
    for (const u of this.unsubs) u();
    this.unsubs.length = 0;
    for (const w of this.waiters) {
      clearTimeout(w.timer);
      w.reject(new Error("Browser disconnected while waiting for download"));
    }
    this.waiters.clear();
  }

  waitForDownload(opts: {
    filenamePattern?: string;
    timeoutMs?: number;
    sinceMs?: number;
  } = {}): Promise<DownloadRecord> {
    const timeoutMs = opts.timeoutMs ?? 30_000;
    const sinceMs = opts.sinceMs ?? Date.now() - 2000;
    const pattern = opts.filenamePattern ? safeCompileRegex(opts.filenamePattern, "i") : undefined;

    // Check if an already-completed download matches
    for (const rec of this.records.values()) {
      if (
        rec.state === "completed" &&
        (rec.completedAt ?? 0) >= sinceMs &&
        (!pattern || pattern.test(rec.suggestedFilename))
      ) {
        return Promise.resolve(rec);
      }
    }

    return new Promise<DownloadRecord>((resolvePromise, rejectPromise) => {
      const waiter: DownloadWaiter = {
        pattern,
        sinceMs,
        resolve: resolvePromise,
        reject: rejectPromise,
        timer: setTimeout(() => {
          this.waiters.delete(waiter);
          rejectPromise(
            new Error(
              `Timed out after ${timeoutMs}ms waiting for download${opts.filenamePattern ? ` matching /${opts.filenamePattern}/` : ""}`
            )
          );
        }, timeoutMs),
      };
      this.waiters.add(waiter);
    });
  }

  private finalizeFile(rec: DownloadRecord): void {
    const guidPath = join(this.downloadDir, rec.guid);
    const directPath = join(this.downloadDir, rec.suggestedFilename);

    let finalPath: string | undefined;
    if (existsSync(guidPath)) {
      const dest = deduplicatePath(this.downloadDir, rec.suggestedFilename);
      try {
        renameSync(guidPath, dest);
        finalPath = dest;
      } catch {
        finalPath = guidPath;
      }
    } else if (existsSync(directPath)) {
      finalPath = directPath;
    }

    if (finalPath && existsSync(finalPath)) {
      rec.path = finalPath;
      try {
        const st = statSync(finalPath);
        rec.sizeBytes = st.size;
        const hash = createHash("sha256");
        hash.update(readFileSync(finalPath));
        rec.sha256 = hash.digest("hex");
      } catch {
        // ignore stat/hash failure
      }
    }
  }

  private notifyWaiters(rec: DownloadRecord): void {
    for (const w of [...this.waiters]) {
      if (w.pattern && !w.pattern.test(rec.suggestedFilename)) continue;
      if ((rec.completedAt ?? Date.now()) < w.sinceMs) continue;
      this.waiters.delete(w);
      clearTimeout(w.timer);
      if (rec.state === "completed") {
        w.resolve(rec);
      } else {
        w.reject(new Error(`Download canceled: ${rec.suggestedFilename}`));
      }
    }
  }

  private trimHistory(): void {
    if (this.records.size <= 50) return;
    const sorted = [...this.records.entries()].sort((a, b) => a[1].startedAt - b[1].startedAt);
    for (const [k, v] of sorted) {
      if (this.records.size <= 50) break;
      if (v.state !== "inProgress") this.records.delete(k);
    }
  }
}
