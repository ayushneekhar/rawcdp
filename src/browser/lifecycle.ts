import { spawn, type ChildProcess } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  unlinkSync,
} from "node:fs";
import { createServer } from "node:net";
import { hostname, platform } from "node:os";
import { join } from "node:path";
import type { Readable, Writable } from "node:stream";
import { buildLaunchArgs, detectBrowser, type DetectedBrowser } from "../browser-detect.ts";
import { CdpClient } from "../cdp/client.ts";
import { PipeTransport, WsTransport } from "../cdp/transport.ts";
import type { BrowserMode, PilotConfig } from "../config.ts";
import { DownloadManager } from "./downloads.ts";
import { HandoffManager, type HandoffManagerOptions } from "../page/handoff.ts";
import { TabController } from "./tab.ts";

export interface MemoryStats {
  rssMb: number;
  pssMb?: number;
}

export interface SessionStatus {
  running: boolean;
  externalOwner: boolean;
  mode: BrowserMode;
  transport: string;
  browser?: { name: string; kind: string; path: string; product?: string };
  pid?: number;
  uptimeSec: number;
  browserUptimeSec?: number;
  idleSec: number;
  idleTimeoutSec: number;
  waitingForHuman: boolean;
  activeTabs: number;
  activeDownloads: number;
  activeHandoffs: number;
  webMcpTools: number;
  daemonMemory: MemoryStats;
  browserMemory?: MemoryStats;
  cdpStats?: { commandCount: number; pendingCount: number; runtimeEnableAttempts: number };
}

function readProcMemory(pid: number): MemoryStats | undefined {
  if (platform() !== "linux") return undefined;
  try {
    const raw = readFileSync(`/proc/${pid}/smaps_rollup`, "utf8");
    const rssMatch = raw.match(/^Rss:\s+(\d+)\s+kB/m);
    const pssMatch = raw.match(/^Pss:\s+(\d+)\s+kB/m);
    if (rssMatch) {
      return {
        rssMb: Number((Number(rssMatch[1]) / 1024).toFixed(1)),
        pssMb: pssMatch ? Number((Number(pssMatch[1]) / 1024).toFixed(1)) : undefined,
      };
    }
  } catch {
    // Fallback to statm
    try {
      const statm = readFileSync(`/proc/${pid}/statm`, "utf8").trim().split(/\s+/);
      const rssPages = Number(statm[1] ?? 0);
      return { rssMb: Number(((rssPages * 4096) / (1024 * 1024)).toFixed(1)) };
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function readProcessTreeMemory(rootPid: number): MemoryStats | undefined {
  if (platform() !== "linux") return undefined;
  try {
    // Collect rootPid + descendants via /proc/<pid>/task/*/children
    const pids = new Set<number>([rootPid]);
    const queue = [rootPid];
    while (queue.length > 0) {
      const pid = queue.shift()!;
      try {
        const children = readFileSync(`/proc/${pid}/task/${pid}/children`, "utf8")
          .trim()
          .split(/\s+/)
          .filter(Boolean);
        for (const c of children) {
          const cpid = Number.parseInt(c, 10);
          if (Number.isFinite(cpid) && !pids.has(cpid)) {
            pids.add(cpid);
            queue.push(cpid);
          }
        }
      } catch {
        // ignore short-lived tasks
      }
    }
    let totalRss = 0;
    let totalPss = 0;
    let hasPss = false;
    for (const p of pids) {
      const m = readProcMemory(p);
      if (m) {
        totalRss += m.rssMb;
        if (m.pssMb !== undefined) {
          totalPss += m.pssMb;
          hasPss = true;
        }
      }
    }
    return {
      rssMb: Number(totalRss.toFixed(1)),
      pssMb: hasPss ? Number(totalPss.toFixed(1)) : undefined,
    };
  } catch {
    return undefined;
  }
}

function isPidAlive(pid: number): boolean {
  if (!Number.isFinite(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    return code === "EPERM";
  }
}

async function allocateFreeLoopbackPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

async function probeCdpEndpoint(
  endpointUrl: string,
  timeoutMs = 200
): Promise<{ webSocketDebuggerUrl: string; product?: string; userAgent?: string } | null> {
  if (endpointUrl.startsWith("ws://") || endpointUrl.startsWith("wss://")) {
    return { webSocketDebuggerUrl: endpointUrl };
  }
  const base = endpointUrl.replace(/\/+$/, "");
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const resp = await fetch(`${base}/json/version`, { signal: ac.signal });
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      webSocketDebuggerUrl?: string;
      Browser?: string;
      "User-Agent"?: string;
    };
    if (!data.webSocketDebuggerUrl) return null;
    return {
      webSocketDebuggerUrl: data.webSocketDebuggerUrl,
      product: data.Browser,
      userAgent: data["User-Agent"],
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Inspects Chromium's SingletonLock in userDataDir.
 * - Dead PID on local host -> cleans stale SingletonLock/Socket/Cookie safely.
 * - Live PID -> returns { alive: true, pid }.
 */
export function inspectSingletonLock(userDataDir: string): {
  exists: boolean;
  alive: boolean;
  pid?: number;
  cleaned: boolean;
} {
  const lockPath = join(userDataDir, "SingletonLock");
  let linkTarget: string;
  try {
    lstatSync(lockPath);
    linkTarget = readlinkSync(lockPath);
  } catch {
    return { exists: false, alive: false, cleaned: false };
  }

  const lastDash = linkTarget.lastIndexOf("-");
  if (lastDash === -1) {
    return { exists: true, alive: false, cleaned: false };
  }

  const lockHost = linkTarget.slice(0, lastDash);
  const pid = Number.parseInt(linkTarget.slice(lastDash + 1), 10);
  const localHost = hostname();

  if (lockHost === localHost && Number.isFinite(pid)) {
    if (isPidAlive(pid)) {
      return { exists: true, alive: true, pid, cleaned: false };
    }
    // Stale lock from dead process: clean safely
    for (const f of ["SingletonLock", "SingletonSocket", "SingletonCookie"]) {
      const p = join(userDataDir, f);
      try {
        unlinkSync(p);
      } catch {
        // ignore missing
      }
    }
    return { exists: false, alive: false, pid, cleaned: true };
  }

  return { exists: true, alive: true, pid: Number.isFinite(pid) ? pid : undefined, cleaned: false };
}

export class BrowserLifecycle {
  public readonly downloads: DownloadManager;
  public readonly handoff: HandoffManager;

  private client?: CdpClient;
  private child?: ChildProcess;
  private browserInfo?: DetectedBrowser;
  private productVersion?: string;
  private rawUserAgent?: string;
  private currentMode: BrowserMode;
  private externalOwner = false;
  private browserStartedAt?: number;
  private readonly daemonStartedAt = Date.now();
  private lastActivityAt = Date.now();
  private waitingForHuman = false;
  private readonly idleInhibitors = new Set<string>();

  private readonly tabs = new Map<string, TabController>(); // targetId -> TabController
  private readonly attachingTabs = new Map<string, Promise<TabController>>(); // deduplicates concurrent attaches
  private readonly mcpSessionTabs = new Map<string, string>(); // mcpSessionId -> targetId
  private activeTabId?: string;
  private lifecycleMutex: Promise<unknown> = Promise.resolve();
  private tabAssignMutex: Promise<unknown> = Promise.resolve();
  private idleTimer?: ReturnType<typeof setInterval>;
  private clientUnsubs: Array<() => void> = [];
  private shuttingDown = false;
  private readonly syncExitHandler: () => void;

  constructor(
    public readonly config: PilotConfig,
    handoffOpts?: HandoffManagerOptions
  ) {
    this.currentMode = config.mode;
    this.downloads = new DownloadManager(config.downloadDir);
    this.handoff = new HandoffManager(this, handoffOpts);
    this.startIdleWatchdog();
    // Guarantee zero orphan browser processes if parent exits unexpectedly
    this.syncExitHandler = () => {
      if (this.child && !this.externalOwner && this.child.exitCode === null) {
        try {
          this.child.kill("SIGTERM");
        } catch {
          // ignore
        }
      }
    };
    process.on("exit", this.syncExitHandler);
  }

  get isRunning(): boolean {
    return Boolean(this.client?.isOpen);
  }

  get mode(): BrowserMode {
    return this.currentMode;
  }

  get isExternalOwner(): boolean {
    return this.externalOwner;
  }

  get cdpClient(): CdpClient | undefined {
    return this.client;
  }

  touchActivity(): void {
    this.lastActivityAt = Date.now();
  }

  getTab(targetId: string): TabController | undefined {
    return this.tabs.get(targetId);
  }

  get isIdleInhibited(): boolean {
    return this.idleInhibitors.size > 0;
  }

  get hasIdleTimerRunning(): boolean {
    return this.idleTimer !== undefined;
  }

  inhibitIdle(key: string): void {
    this.idleInhibitors.add(key);
    this.touchActivity();
    if (this.idleTimer) {
      clearInterval(this.idleTimer);
      this.idleTimer = undefined;
    }
  }

  releaseIdle(key: string): void {
    this.idleInhibitors.delete(key);
    this.touchActivity();
    if (this.idleInhibitors.size === 0 && !this.idleTimer && !this.shuttingDown) {
      this.startIdleWatchdog();
    }
  }

  isIdleSleepEligible(now = Date.now()): boolean {
    if (this.config.idleTimeoutSec <= 0) return false;
    if (!this.isRunning || this.externalOwner) return false;
    if (this.waitingForHuman || this.isIdleInhibited || this.downloads.hasActiveDownloads) {
      return false;
    }
    for (const tab of this.tabs.values()) {
      if (tab.activeOps > 0) return false;
    }
    return (now - this.lastActivityAt) / 1000 >= this.config.idleTimeoutSec;
  }

  /**
   * Attach an already-connected CdpClient (e.g. custom CdpTransport or MockTransport).
   */
  async attachCdpClient(
    client: CdpClient,
    opts: { externalOwner?: boolean; product?: string; userAgent?: string } = {}
  ): Promise<void> {
    await this.attachClient(
      client,
      opts.externalOwner ?? false,
      undefined,
      opts.product,
      opts.userAgent
    );
  }

  setWaitingForHuman(waiting: boolean): void {
    this.waitingForHuman = waiting;
    this.touchActivity();
  }

  setIdleTimeout(seconds: number): void {
    this.config.idleTimeoutSec = Math.max(0, seconds);
    this.touchActivity();
  }

  private withMutex<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.lifecycleMutex.then(fn, fn);
    this.lifecycleMutex = next.catch(() => {});
    return next;
  }

  private withTabAssignMutex<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.tabAssignMutex.then(fn, fn);
    this.tabAssignMutex = next.catch(() => {});
    return next;
  }

  async ensureBrowser(requestedMode?: BrowserMode): Promise<CdpClient> {
    this.touchActivity();
    if (this.client?.isOpen) {
      return this.client;
    }

    return this.withMutex(async () => {
      if (this.client?.isOpen) return this.client;

      const mode = requestedMode ?? this.config.mode;
      this.currentMode = mode;

      // 1. Explicit CDP attach URL (--cdp-url)
      if (this.config.cdpUrl) {
        const info = await probeCdpEndpoint(this.config.cdpUrl, 3000);
        if (!info) {
          throw new Error(`Could not connect to CDP endpoint: ${this.config.cdpUrl}`);
        }
        const transport = await WsTransport.connect(info.webSocketDebuggerUrl);
        await this.attachClient(new CdpClient(transport), true, undefined, info.product, info.userAgent);
        return this.client!;
      }

      // 2. Inspect SingletonLock in userDataDir
      mkdirSync(this.config.userDataDir, { recursive: true });
      const lock = inspectSingletonLock(this.config.userDataDir);
      if (lock.alive) {
        if (this.config.attachPort > 0) {
          const probe = await probeCdpEndpoint(`http://127.0.0.1:${this.config.attachPort}`, 300);
          if (probe) {
            const transport = await WsTransport.connect(probe.webSocketDebuggerUrl);
            await this.attachClient(
              new CdpClient(transport),
              true,
              undefined,
              probe.product,
              probe.userAgent
            );
            return this.client!;
          }
        }
        throw new Error(
          `Profile "${this.config.userDataDir}" is already locked by running browser PID ${lock.pid ?? "unknown"} without an active CDP port. ` +
            `Close it, pass --cdp-url, or choose a separate --user-data-dir.`
        );
      }

      // 3. Detect browser and spawn cleanly
      const detected = detectBrowser(this.config.browser);
      this.browserInfo = detected;

      if (this.config.transport === "pipe") {
        await this.spawnPipeBrowser(detected, mode);
      } else {
        await this.spawnWsBrowser(detected, mode);
      }

      return this.client!;
    });
  }

  private async spawnPipeBrowser(detected: DetectedBrowser, mode: BrowserMode): Promise<void> {
    const args = buildLaunchArgs({
      browser: detected,
      config: this.config,
      mode,
      transport: "pipe",
    });

    const child = spawn(detected.path, args, {
      stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"],
      detached: false,
    });

    let stderrTail = "";
    child.stderr?.on("data", (d: Buffer) => {
      stderrTail = (stderrTail + d.toString("utf8")).slice(-2000);
    });

    const fd3 = child.stdio[3] as Writable | null;
    const fd4 = child.stdio[4] as Readable | null;
    if (!fd3 || !fd4) {
      child.kill("SIGKILL");
      throw new Error("Failed to open FD 3/4 anonymous pipes for --remote-debugging-pipe");
    }

    const transport = new PipeTransport(fd3, fd4);
    const client = new CdpClient(transport);

    let earlyExit: string | null = null;
    const onExit = (code: number | null, sig: NodeJS.Signals | null) => {
      earlyExit = `code=${code} signal=${sig}`;
      transport.close();
    };
    child.once("exit", onExit);

    try {
      // Sending Browser.getVersion immediately awaits Chromium's DevTools pipe readiness
      const ver = await client.send<{ product?: string; userAgent?: string }>(
        "Browser.getVersion",
        {},
        undefined,
        12_000
      );
      child.off("exit", onExit);
      await this.attachClient(client, false, child, ver.product, ver.userAgent);
    } catch (err) {
      child.off("exit", onExit);
      client.close();
      this.killChildQuietly(child);
      const detail = earlyExit ? ` (${earlyExit})` : "";
      const stderrMsg = stderrTail.trim() ? `\nBrowser stderr: ${stderrTail.trim().slice(-400)}` : "";
      throw new Error(
        `Failed to start ${detected.name} via --remote-debugging-pipe${detail}: ${
          err instanceof Error ? err.message : String(err)
        }${stderrMsg}`
      );
    }
  }

  private async spawnWsBrowser(detected: DetectedBrowser, mode: BrowserMode): Promise<void> {
    const wsPort = this.config.wsPort > 0 ? this.config.wsPort : await allocateFreeLoopbackPort();
    const args = buildLaunchArgs({
      browser: detected,
      config: this.config,
      mode,
      transport: "ws",
      wsPort,
    });

    const child = spawn(detected.path, args, {
      stdio: ["ignore", "ignore", "pipe"],
      detached: false,
    });

    let stderrTail = "";
    child.stderr?.on("data", (d: Buffer) => {
      stderrTail = (stderrTail + d.toString("utf8")).slice(-2000);
    });

    let exited = false;
    child.once("exit", () => {
      exited = true;
    });

    const deadline = Date.now() + 10_000;
    let info: { webSocketDebuggerUrl: string; product?: string; userAgent?: string } | null = null;
    while (Date.now() < deadline && !exited) {
      info = await probeCdpEndpoint(`http://127.0.0.1:${wsPort}`, 150);
      if (info) break;
      await new Promise((r) => setTimeout(r, 25));
    }

    if (!info) {
      this.killChildQuietly(child);
      throw new Error(
        `Timed out waiting for ${detected.name} CDP WebSocket on 127.0.0.1:${wsPort}` +
          (stderrTail.trim() ? `\nBrowser stderr: ${stderrTail.trim().slice(-400)}` : "")
      );
    }

    const transport = await WsTransport.connect(info.webSocketDebuggerUrl);
    const client = new CdpClient(transport);
    await this.attachClient(client, false, child, info.product, info.userAgent);
  }

  private async attachClient(
    client: CdpClient,
    externalOwner: boolean,
    child?: ChildProcess,
    product?: string,
    userAgent?: string
  ): Promise<void> {
    this.client = client;
    this.externalOwner = externalOwner;
    this.child = child;
    this.productVersion = product;
    this.rawUserAgent = userAgent;
    this.browserStartedAt = Date.now();
    this.waitingForHuman = false;
    this.touchActivity();

    if (!this.productVersion || !this.rawUserAgent) {
      try {
        const ver = await client.send<{ product?: string; userAgent?: string }>("Browser.getVersion");
        this.productVersion = ver.product ?? this.productVersion;
        this.rawUserAgent = ver.userAgent ?? this.rawUserAgent;
      } catch {
        // ignore
      }
    }

    // Track browser-level target creation/destruction (popups & closed tabs)
    await client.send("Target.setDiscoverTargets", { discover: true }).catch(() => {});

    this.clientUnsubs = [
      client.on("Target.targetCreated", (params) => {
        const info = (params.targetInfo ?? {}) as {
          targetId?: string;
          type?: string;
          url?: string;
          openerId?: string;
        };
        if (info.type !== "page" || !info.targetId) return;
        if (info.openerId && this.tabs.has(info.openerId)) {
          const opener = this.tabs.get(info.openerId)!;
          opener.recordPopup(info.targetId, info.url ?? "about:blank");
          // Eagerly attach to popup tab so dialogs/network are captured immediately
          void this.attachTabById(info.targetId, true).catch(() => {});
        }
      }),
      client.on("Target.targetDestroyed", (params) => {
        const targetId = String(params.targetId ?? "");
        void this.handoff.handleTabClosed(targetId).catch(() => {});
        const tab = this.tabs.get(targetId);
        if (tab) {
          tab.dispose();
          this.tabs.delete(targetId);
          for (const [sid, tid] of this.mcpSessionTabs) {
            if (tid === targetId) this.mcpSessionTabs.delete(sid);
          }
          if (this.activeTabId === targetId) {
            this.activeTabId = this.tabs.keys().next().value;
          }
        }
      }),
      client.onClose(() => {
        this.handleDisconnect();
      }),
    ];

    if (child) {
      child.once("exit", () => {
        this.handleDisconnect();
      });
    }

    await this.downloads.attach(client);
  }

  private handleDisconnect(): void {
    void this.handoff.handleBrowserDisconnected().catch(() => {});
    for (const u of this.clientUnsubs) u();
    this.clientUnsubs = [];
    for (const tab of this.tabs.values()) {
      tab.dispose();
    }
    this.tabs.clear();
    this.mcpSessionTabs.clear();
    this.activeTabId = undefined;
    this.downloads.detach();
    this.client = undefined;
    this.child = undefined;
    this.browserStartedAt = undefined;
    this.externalOwner = false;
  }

  /**
   * Resolve or create the right TabController:
   * - Explicit `tabId`: attaches to that exact targetId.
   * - `mcpSessionId` (Streamable HTTP concurrency): binds each MCP session to its own dedicated tab!
   * - Default: attaches to active/first page tab or opens a new one.
   */
  async resolveTab(opts: {
    tabId?: string;
    mcpSessionId?: string;
    mode?: BrowserMode;
  } = {}): Promise<TabController> {
    await this.ensureBrowser(opts.mode);

    if (opts.tabId) {
      const existing = this.tabs.get(opts.tabId);
      if (existing && !existing.isDisposed) {
        this.activeTabId = existing.targetId;
        existing.lastUsedAt = Date.now();
        return existing;
      }
      return this.attachTabById(opts.tabId, false);
    }

    // Session-scoped tab affinity for parallel MCP agents (serialized to prevent blank-tab collisions)
    if (opts.mcpSessionId) {
      const sid = opts.mcpSessionId;
      return this.withTabAssignMutex(async () => {
        const boundId = this.mcpSessionTabs.get(sid);
        if (boundId) {
          const boundTab = this.tabs.get(boundId);
          if (boundTab && !boundTab.isDisposed) {
            boundTab.lastUsedAt = Date.now();
            return boundTab;
          }
          this.mcpSessionTabs.delete(sid);
        }

        // First session can reuse initial blank tab; additional concurrent sessions get distinct tabs
        const claimedIds = new Set(this.mcpSessionTabs.values());
        const targets = await this.listPageTargets();
        const unclaimedBlank = targets.find(
          (t) =>
            !claimedIds.has(t.targetId) &&
            (t.url === "about:blank" || t.url === "" || t.url === "chrome://newtab/")
        );
        if (unclaimedBlank && this.mcpSessionTabs.size === 0) {
          const tab = await this.attachTabById(unclaimedBlank.targetId, !this.externalOwner);
          this.mcpSessionTabs.set(sid, tab.targetId);
          this.activeTabId = tab.targetId;
          return tab;
        }

        const fresh = await this.createTab("about:blank");
        this.mcpSessionTabs.set(sid, fresh.targetId);
        this.activeTabId = fresh.targetId;
        return fresh;
      });
    }

    if (this.activeTabId) {
      const active = this.tabs.get(this.activeTabId);
      if (active && !active.isDisposed) {
        active.lastUsedAt = Date.now();
        return active;
      }
    }

    const targets = await this.listPageTargets();
    const first = targets[0];
    if (first) {
      const tab = await this.attachTabById(first.targetId, !this.externalOwner);
      this.activeTabId = tab.targetId;
      return tab;
    }

    const created = await this.createTab("about:blank");
    this.activeTabId = created.targetId;
    return created;
  }

  async listPageTargets(): Promise<
    Array<{ targetId: string; url: string; title: string; attached: boolean; active: boolean }>
  > {
    if (!this.client?.isOpen) return [];
    const res = await this.client.send<{
      targetInfos?: Array<{ targetId: string; type: string; url: string; title: string }>;
    }>("Target.getTargets");
    const pages = (res.targetInfos ?? []).filter((t) => t.type === "page");
    return pages.map((p) => {
      const tab = this.tabs.get(p.targetId);
      return {
        targetId: p.targetId,
        url: tab?.url || p.url,
        title: tab?.title || p.title,
        attached: Boolean(tab),
        active: p.targetId === this.activeTabId,
      };
    });
  }

  async attachTabById(targetId: string, daemonOwned: boolean): Promise<TabController> {
    const existing = this.tabs.get(targetId);
    if (existing && !existing.isDisposed) return existing;
    const inFlight = this.attachingTabs.get(targetId);
    if (inFlight) return inFlight;
    if (!this.client?.isOpen) throw new Error("Browser is not running");

    const promise = (async () => {
      const { sessionId } = await this.client!.send<{ sessionId: string }>(
        "Target.attachToTarget",
        { targetId, flatten: true }
      );
      const headlessUa = this.currentMode === "headless" ? this.rawUserAgent : undefined;
      const tab = new TabController(
        this.client!,
        targetId,
        sessionId,
        daemonOwned,
        headlessUa,
        this.config.enableWebMCP
      );
      this.tabs.set(targetId, tab);
      await tab.init();
      return tab;
    })();

    this.attachingTabs.set(targetId, promise);
    try {
      return await promise;
    } finally {
      this.attachingTabs.delete(targetId);
    }
  }

  async createTab(url = "about:blank", opts: { enforceCap?: boolean } = {}): Promise<TabController> {
    await this.ensureBrowser();
    if (opts.enforceCap !== false) {
      await this.enforceTabCap();
    }
    const { targetId } = await this.client!.send<{ targetId: string }>("Target.createTarget", {
      url,
    });
    const tab = await this.attachTabById(targetId, true);
    tab.url = url;
    this.activeTabId = targetId;
    return tab;
  }

  async focusTab(targetId: string): Promise<TabController> {
    await this.ensureBrowser();
    await this.client!.send("Target.activateTarget", { targetId });
    const tab = await this.attachTabById(targetId, false);
    this.activeTabId = targetId;
    return tab;
  }

  async closeTab(targetId: string): Promise<boolean> {
    if (!this.client?.isOpen) return false;
    await this.handoff.handleTabClosed(targetId).catch(() => {});
    const tab = this.tabs.get(targetId);
    tab?.dispose();
    this.tabs.delete(targetId);
    for (const [sid, tid] of this.mcpSessionTabs) {
      if (tid === targetId) this.mcpSessionTabs.delete(sid);
    }
    if (this.activeTabId === targetId) {
      this.activeTabId = this.tabs.keys().next().value;
    }
    try {
      await this.client.send("Target.closeTarget", { targetId }, undefined, 5000);
      return true;
    } catch {
      return false;
    }
  }

  async releaseMcpSession(mcpSessionId: string): Promise<void> {
    const tabId = this.mcpSessionTabs.get(mcpSessionId);
    this.mcpSessionTabs.delete(mcpSessionId);
    if (!tabId) return;
    const tab = this.tabs.get(tabId);
    if (tab && tab.daemonOwned && this.tabs.size > 1 && !this.handoff.hasActiveForTab(tabId)) {
      await this.closeTab(tabId).catch(() => {});
    }
  }

  private async enforceTabCap(): Promise<void> {
    if (this.tabs.size < this.config.maxTabs) return;
    const claimed = new Set(this.mcpSessionTabs.values());
    const candidates = [...this.tabs.values()]
      .filter(
        (t) =>
          t.daemonOwned &&
          t.activeOps === 0 &&
          !claimed.has(t.targetId) &&
          !this.handoff.hasActiveForTab(t.targetId)
      )
      .sort((a, b) => a.lastUsedAt - b.lastUsedAt);

    while (this.tabs.size >= this.config.maxTabs && candidates.length > 0) {
      const victim = candidates.shift()!;
      await this.closeTab(victim.targetId).catch(() => {});
    }
  }

  /**
   * Cleanly closes daemon-owned browser via CDP `Browser.close` (flushing cookies & removing SingletonLock).
   * If attached to a user's external browser (`externalOwner = true`), disconnects without killing it.
   */
  async sleep(): Promise<{ closed: boolean; externalOwner: boolean; elapsedMs: number }> {
    return this.withMutex(async () => {
      const t0 = performance.now();
      if (!this.client?.isOpen) {
        return { closed: false, externalOwner: false, elapsedMs: 0 };
      }

      const wasExternal = this.externalOwner;
      const client = this.client;
      const child = this.child;

      if (wasExternal) {
        client.close();
        this.handleDisconnect();
        return {
          closed: false,
          externalOwner: true,
          elapsedMs: Math.round(performance.now() - t0),
        };
      }

      // Send CDP Browser.close for clean SQLite flush & SingletonLock removal
      const exitPromise = child
        ? new Promise<void>((resolve) => {
            if (child.exitCode !== null || child.killed) {
              resolve();
              return;
            }
            child.once("exit", () => resolve());
          })
        : Promise.resolve();

      await client.send("Browser.close", {}, undefined, 3000).catch(() => {});

      if (child && child.exitCode === null) {
        const exitedClean = await Promise.race([
          exitPromise.then(() => true),
          new Promise<boolean>((r) => setTimeout(() => r(false), 3000)),
        ]);
        if (!exitedClean) {
          try {
            child.kill("SIGTERM");
          } catch {
            // ignore
          }
          const exitedTerm = await Promise.race([
            exitPromise.then(() => true),
            new Promise<boolean>((r) => setTimeout(() => r(false), 3000)),
          ]);
          if (!exitedTerm) {
            try {
              child.kill("SIGKILL");
            } catch {
              // ignore
            }
          }
        }
      }

      client.close();
      this.handleDisconnect();
      return {
        closed: true,
        externalOwner: false,
        elapsedMs: Math.round(performance.now() - t0),
      };
    });
  }

  /**
   * Seamless headless -> GUI handoff for CAPTCHA / 2FA / manual sign-in.
   * If already in GUI mode, 0ms instant handoff.
   */
  async handoffGui(tabId?: string): Promise<{
    mode: BrowserMode;
    handoffMs: number;
    url: string;
    rdpReady: boolean;
  }> {
    const t0 = performance.now();
    this.waitingForHuman = true;

    if (this.isRunning && this.currentMode === "gui") {
      const targetTab = (tabId ? this.tabs.get(tabId) : undefined) ??
        (this.activeTabId ? this.tabs.get(this.activeTabId) : undefined);
      const url = targetTab?.url ?? "about:blank";
      if (targetTab) {
        await this.client?.send("Target.activateTarget", { targetId: targetTab.targetId }).catch(() => {});
      }
      return {
        mode: "gui",
        handoffMs: Math.round(performance.now() - t0),
        url,
        rdpReady: true,
      };
    }

    // Snapshot active URL before closing headless browser
    let resumeUrl = "about:blank";
    if (this.isRunning) {
      const targetTab = (tabId ? this.tabs.get(tabId) : undefined) ??
        (this.activeTabId ? this.tabs.get(this.activeTabId) : undefined);
      resumeUrl = targetTab?.url ?? "about:blank";
      await this.sleep();
    }

    await this.ensureBrowser("gui");
    const tab = await this.resolveTab({ mode: "gui" });
    if (resumeUrl && resumeUrl !== "about:blank") {
      await tab.session.send("Page.navigate", { url: resumeUrl }).catch(() => {});
      tab.url = resumeUrl;
    }
    this.waitingForHuman = true;
    return {
      mode: "gui",
      handoffMs: Math.round(performance.now() - t0),
      url: resumeUrl,
      rdpReady: true,
    };
  }

  async getStatus(): Promise<SessionStatus> {
    const daemonMem =
      readProcMemory(process.pid) ?? {
        rssMb: Number((process.memoryUsage().rss / (1024 * 1024)).toFixed(1)),
      };
    const browserMem = this.child?.pid ? readProcessTreeMemory(this.child.pid) : undefined;

    let webMcpCount = 0;
    for (const t of this.tabs.values()) {
      webMcpCount += t.webMcpTools.size;
    }

    const targets = this.isRunning ? await this.listPageTargets() : [];

    return {
      running: this.isRunning,
      externalOwner: this.externalOwner,
      mode: this.currentMode,
      transport: this.client?.transport.kind ?? this.config.transport,
      browser: this.browserInfo
        ? {
            name: this.browserInfo.name,
            kind: this.browserInfo.kind,
            path: this.browserInfo.path,
            product: this.productVersion,
          }
        : this.productVersion
          ? { name: "External CDP", kind: "unknown", path: this.config.cdpUrl ?? "", product: this.productVersion }
          : undefined,
      pid: this.child?.pid,
      uptimeSec: Math.round((Date.now() - this.daemonStartedAt) / 1000),
      browserUptimeSec: this.browserStartedAt
        ? Math.round((Date.now() - this.browserStartedAt) / 1000)
        : undefined,
      idleSec: Math.round((Date.now() - this.lastActivityAt) / 1000),
      idleTimeoutSec: this.config.idleTimeoutSec,
      waitingForHuman: this.waitingForHuman || this.isIdleInhibited,
      activeTabs: targets.length,
      activeDownloads: this.downloads.hasActiveDownloads ? 1 : 0,
      activeHandoffs: this.handoff.activeCount,
      webMcpTools: webMcpCount,
      daemonMemory: daemonMem,
      browserMemory: browserMem,
      cdpStats: this.client
        ? {
            commandCount: this.client.stats.commandCount,
            pendingCount: this.client.stats.pendingCount,
            runtimeEnableAttempts: this.client.stats.runtimeEnableAttempts,
          }
        : undefined,
    };
  }

  async getCookiesSummary(domainFilter?: string): Promise<{
    total: number;
    domains: Array<{ domain: string; count: number; secure: number; httpOnly: number }>;
  }> {
    await this.ensureBrowser();
    const res = await this.client!.send<{
      cookies?: Array<{ domain: string; secure?: boolean; httpOnly?: boolean }>;
    }>("Storage.getCookies");
    const all = res.cookies ?? [];
    const filterLower = domainFilter?.toLowerCase();
    const byDomain = new Map<string, { count: number; secure: number; httpOnly: number }>();

    let total = 0;
    for (const c of all) {
      if (filterLower && !c.domain.toLowerCase().includes(filterLower)) continue;
      total++;
      const entry = byDomain.get(c.domain) ?? { count: 0, secure: 0, httpOnly: 0 };
      entry.count++;
      if (c.secure) entry.secure++;
      if (c.httpOnly) entry.httpOnly++;
      byDomain.set(c.domain, entry);
    }

    const domains = [...byDomain.entries()]
      .map(([domain, stats]) => ({ domain, ...stats }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 40);

    return { total, domains };
  }

  async shutdown(): Promise<void> {
    if (this.shuttingDown) return;
    this.shuttingDown = true;
    process.off("exit", this.syncExitHandler);
    await this.handoff.disposeAll().catch(() => {});
    if (this.idleTimer) {
      clearInterval(this.idleTimer);
      this.idleTimer = undefined;
    }
    await this.sleep().catch(() => {});
  }

  private startIdleWatchdog(): void {
    if (this.idleTimer || this.shuttingDown || this.isIdleInhibited) return;
    this.idleTimer = setInterval(() => {
      if (this.isIdleSleepEligible()) {
        void this.sleep().catch(() => {});
      }
    }, 10_000);
    this.idleTimer.unref();
  }

  private killChildQuietly(child: ChildProcess): void {
    try {
      child.kill("SIGTERM");
    } catch {
      // ignore
    }
    setTimeout(() => {
      if (child.exitCode === null) {
        try {
          child.kill("SIGKILL");
        } catch {
          // ignore
        }
      }
    }, 2000).unref();
  }
}
