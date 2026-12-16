import type { CdpClient, CdpSession } from "../cdp/client.ts";
import { IsolatedWorldManager } from "../cdp/isolated-eval.ts";
import { NetworkTap } from "../page/network.ts";
import type { ExtractedElement, PageDigestSnapshot } from "../page/diff.ts";
import { SecretRedactor } from "../page/secret.ts";
import { applyHeadlessStealth } from "./stealth.ts";

export interface OopifTarget {
  frameIndex: number;
  targetId: string;
  sessionId: string;
  url: string;
  session: CdpSession;
  isolated: IsolatedWorldManager;
}

export interface WebMcpToolInfo {
  name: string;
  description: string;
  inputSchema?: Record<string, unknown>;
  frameId: string;
  annotations?: Record<string, unknown>;
}

export interface DialogPolicy {
  action: "accept" | "dismiss";
  promptText?: string;
}

export interface PopupNotice {
  tabId: string;
  url: string;
  openedAt: number;
}

/**
 * Per-tab controller owning:
 * - IsolatedWorldManager (zero Runtime.enable)
 * - NetworkTap (XHR/fetch JSON ring buffer + asset blocking)
 * - OOPIF auto-attach (@fNeM routing)
 * - Focus emulation (defeats background throttling without stealing OS focus)
 * - JS dialog safety handler (prevents alert/confirm/beforeunload freezes)
 * - Native Chromium 156 WebMCP passive tool listener
 * - Per-tab async serial queue so parallel tabs run concurrently without races
 */
export class TabController {
  public readonly session: CdpSession;
  public readonly isolated: IsolatedWorldManager;
  public readonly network: NetworkTap;
  public readonly oopifs = new Map<string, OopifTarget>(); // sessionId -> OopifTarget
  public readonly webMcpTools = new Map<string, WebMcpToolInfo>(); // `${frameId}:${name}` -> info
  public readonly refMap = new Map<string, ExtractedElement>();
  public readonly secretRedactor = new SecretRedactor();

  public url = "about:blank";
  public title = "";
  public lastSnapshot?: PageDigestSnapshot;
  public lastUsedAt = Date.now();
  public nextDialogPolicy?: DialogPolicy;
  public activeOps = 0;

  private readonly pendingDialogs: string[] = [];
  private readonly pendingPopups: PopupNotice[] = [];
  private readonly unsubs: Array<() => void> = [];
  private oopifCounter = 0;
  private queueTail: Promise<unknown> = Promise.resolve();
  private disposed = false;

  constructor(
    public readonly client: CdpClient,
    public readonly targetId: string,
    public readonly sessionId: string,
    public readonly daemonOwned: boolean,
    private readonly headlessRawUa?: string,
    private readonly enableWebMcp = true
  ) {
    this.session = client.session(sessionId);
    this.isolated = new IsolatedWorldManager(this.session);
    this.network = new NetworkTap(this.session);
  }

  get isDisposed(): boolean {
    return this.disposed;
  }

  async init(): Promise<void> {
    // Enable core domains — NEVER Runtime.enable!
    await this.session.send("Page.enable");
    await this.session.send("DOM.enable").catch(() => {});
    await this.network.enable();

    // Prevent background/unfocused throttling without stealing Wayland/OS focus
    await this.session.send("Emulation.setFocusEmulationEnabled", { enabled: true }).catch(() => {});

    // Headless stealth UA + Sec-CH-UA synchronization (only when headless)
    if (this.headlessRawUa) {
      await applyHeadlessStealth(this.session, this.headlessRawUa).catch(() => {});
    }

    // Track main frame navigation URLs
    this.unsubs.push(
      this.session.on("Page.frameNavigated", (params) => {
        const frame = params.frame as { id?: string; parentId?: string; url?: string } | undefined;
        if (frame && !frame.parentId && frame.url) {
          this.url = frame.url;
          this.webMcpTools.clear();
          this.secretRedactor.clear();
        }
      })
    );

    // JS Dialog safety handler: never let alert/confirm/beforeunload deadlock CDP
    this.unsubs.push(
      this.session.on("Page.javascriptDialogOpening", (params) => {
        const type = String(params.type ?? "alert");
        const message = String(params.message ?? "");
        const policy = this.nextDialogPolicy;
        this.nextDialogPolicy = undefined;

        let accept = false;
        let promptText: string | undefined;
        if (type === "beforeunload") {
          accept = true;
        } else if (policy) {
          accept = policy.action === "accept";
          promptText = policy.promptText;
        } else {
          // Accept informational alerts, dismiss blocking confirms/prompts by default
          accept = type === "alert";
        }

        this.pendingDialogs.push(`[${type} -> ${accept ? "accepted" : "dismissed"}]: "${message.slice(0, 200)}"`);
        this.session
          .send(
            "Page.handleJavaScriptDialog",
            promptText !== undefined ? { accept, promptText } : { accept },
            3000
          )
          .catch(() => {});
      })
    );

    // Cross-origin OOPIF auto-attach (verified zero Runtime.enable)
    this.unsubs.push(
      this.session.on("Target.attachedToTarget", (params) => {
        const childSessionId = String(params.sessionId ?? "");
        const info = (params.targetInfo ?? {}) as {
          targetId?: string;
          type?: string;
          url?: string;
        };
        if (!childSessionId || info.type !== "iframe") return;
        void this.attachOopif(childSessionId, info.targetId ?? "", info.url ?? "");
      })
    );

    this.unsubs.push(
      this.session.on("Target.detachedFromTarget", (params) => {
        const childSessionId = String(params.sessionId ?? "");
        const oopif = this.oopifs.get(childSessionId);
        if (oopif) {
          oopif.isolated.dispose();
          this.client.clearSessionListeners(childSessionId);
          this.oopifs.delete(childSessionId);
        }
      })
    );

    await this.session
      .send("Target.setAutoAttach", {
        autoAttach: true,
        waitForDebuggerOnStart: false,
        flatten: true,
        filter: [{ type: "iframe", exclude: false }],
      })
      .catch(() => {
        // Fallback without filter on older Chromium
        return this.session
          .send("Target.setAutoAttach", {
            autoAttach: true,
            waitForDebuggerOnStart: false,
            flatten: true,
          })
          .catch(() => {});
      });

    // Passive Chromium 156 WebMCP discovery (fails silently on older Chromium)
    if (this.enableWebMcp) {
      this.unsubs.push(
        this.session.on("WebMCP.toolsAdded", (params) => {
          const tools = Array.isArray(params.tools) ? params.tools : [];
          for (const t of tools as Array<Record<string, unknown>>) {
            const name = String(t.name ?? "");
            const frameId = String(t.frameId ?? "main");
            if (!name) continue;
            this.webMcpTools.set(`${frameId}:${name}`, {
              name,
              description: String(t.description ?? ""),
              inputSchema: t.inputSchema as Record<string, unknown> | undefined,
              frameId,
              annotations: t.annotations as Record<string, unknown> | undefined,
            });
          }
        })
      );
      this.unsubs.push(
        this.session.on("WebMCP.toolsRemoved", (params) => {
          const tools = Array.isArray(params.tools) ? params.tools : [];
          for (const t of tools as Array<Record<string, unknown>>) {
            const name = String(t.name ?? "");
            const frameId = String(t.frameId ?? "main");
            this.webMcpTools.delete(`${frameId}:${name}`);
          }
        })
      );
      await this.session.send("WebMCP.enable").catch(() => {});
    }
  }

  private async attachOopif(
    childSessionId: string,
    targetId: string,
    url: string
  ): Promise<void> {
    if (this.disposed || this.oopifs.has(childSessionId)) return;
    const childSession = this.client.session(childSessionId);
    const childIsolated = new IsolatedWorldManager(childSession);
    const frameIndex = ++this.oopifCounter;
    const oopif: OopifTarget = {
      frameIndex,
      targetId,
      sessionId: childSessionId,
      url,
      session: childSession,
      isolated: childIsolated,
    };
    this.oopifs.set(childSessionId, oopif);

    try {
      await childSession.send("Page.enable", {}, 5000);
      await childSession.send("DOM.enable", {}, 5000).catch(() => {});
      if (this.headlessRawUa) {
        await applyHeadlessStealth(childSession, this.headlessRawUa).catch(() => {});
      }
      await childSession
        .send(
          "Target.setAutoAttach",
          {
            autoAttach: true,
            waitForDebuggerOnStart: false,
            flatten: true,
            filter: [{ type: "iframe", exclude: false }],
          },
          5000
        )
        .catch(() => {});
    } catch {
      // OOPIF may have navigated or detached rapidly
    }
  }

  getOopifByFrameIndex(frameIndex: number): OopifTarget | undefined {
    for (const o of this.oopifs.values()) {
      if (o.frameIndex === frameIndex) return o;
    }
    return undefined;
  }

  recordPopup(tabId: string, url: string): void {
    this.pendingPopups.push({ tabId, url, openedAt: Date.now() });
    if (this.pendingPopups.length > 20) this.pendingPopups.shift();
  }

  drainDialogs(): string[] {
    if (this.pendingDialogs.length === 0) return [];
    return this.pendingDialogs.splice(0, this.pendingDialogs.length);
  }

  drainPopups(): PopupNotice[] {
    if (this.pendingPopups.length === 0) return [];
    return this.pendingPopups.splice(0, this.pendingPopups.length);
  }

  updateSnapshot(snap: PageDigestSnapshot): void {
    // Scrub any secrets typed on this tab before storing snapshot in memory
    if (this.secretRedactor.hasSecrets) {
      for (const el of snap.elements) {
        if (el.value) el.value = this.secretRedactor.redact(el.value);
        if (el.name) el.name = this.secretRedactor.redact(el.name);
      }
      snap.alerts = snap.alerts.map((a) => this.secretRedactor.redact(a));
    }
    this.lastSnapshot = snap;
    this.url = snap.url || this.url;
    this.title = snap.title || this.title;
    this.refMap.clear();
    for (const el of snap.elements) {
      this.refMap.set(el.ref, el);
    }
  }

  getAllFrameUrls(): string[] {
    const urls: string[] = [this.url];
    for (const o of this.oopifs.values()) {
      if (o.url) urls.push(o.url);
    }
    return urls;
  }

  /**
   * Serialize operations targeting THIS tab while allowing other tabs to run concurrently.
   */
  enqueue<T>(fn: () => Promise<T>): Promise<T> {
    this.lastUsedAt = Date.now();
    const run = async (): Promise<T> => {
      this.activeOps++;
      this.lastUsedAt = Date.now();
      try {
        return await fn();
      } finally {
        this.activeOps--;
        this.lastUsedAt = Date.now();
      }
    };
    const next = this.queueTail.then(run, run);
    this.queueTail = next.catch(() => {});
    return next;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.secretRedactor.clear();
    for (const u of this.unsubs) u();
    this.unsubs.length = 0;
    this.isolated.dispose();
    this.network.dispose();
    for (const o of this.oopifs.values()) {
      o.isolated.dispose();
      this.client.clearSessionListeners(o.sessionId);
    }
    this.oopifs.clear();
    this.client.clearSessionListeners(this.sessionId);
  }
}
