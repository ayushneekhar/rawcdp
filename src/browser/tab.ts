import type { CdpClient, CdpSession } from "../cdp/client.ts";
import { IsolatedWorldManager } from "../cdp/isolated-eval.ts";
import { NetworkTap } from "../page/network.ts";
import type { ExtractedElement, PageDigestSnapshot } from "../page/diff.ts";
import { SecretRedactor } from "../page/secret.ts";
import { applyHeadlessStealth } from "./stealth.ts";

interface FrameTree {
  frame: { id: string; url: string };
  childFrames?: FrameTree[];
}

export interface FrameHandle {
  frameId: string;
  localChild: boolean;
  frameIndex: number;
  sessionId: string;
  url: string;
  session: CdpSession;
  isolated: IsolatedWorldManager;
}

export interface OopifTarget extends FrameHandle {
  targetId: string;
  parentSessionId: string;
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
  private frameCounter = 0;
  private readonly localFrames = new Map<string, FrameHandle>();
  private readonly attaching = new Map<string, Promise<void>>();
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

    await this.watchFrames(this.session);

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

  // Flattened events still arrive on the immediate parent session. Install
  // listeners before enabling auto-attach, including on every nested OOPIF.
  private async watchFrames(session: CdpSession): Promise<void> {
    session.on("Target.attachedToTarget", ({ sessionId, targetInfo }) => {
      const info = targetInfo as { targetId?: string; type?: string; url?: string } | undefined;
      if (this.disposed || info?.type !== "iframe" || !info.targetId) return;
      if (typeof sessionId !== "string" || this.oopifs.has(sessionId)) return;
      const child = this.client.session(sessionId);
      const frame: OopifTarget = {
        frameIndex: ++this.frameCounter,
        frameId: info.targetId,
        targetId: info.targetId,
        sessionId,
        parentSessionId: session.sessionId,
        localChild: false,
        url: info.url ?? "",
        session: child,
        isolated: new IsolatedWorldManager(child),
      };
      this.oopifs.set(sessionId, frame);
      const ready = Promise.all([
        this.watchFrames(child),
        child.send("Page.enable", {}, 5000).catch(() => {}),
        child.send("DOM.enable", {}, 5000).catch(() => {}),
        this.headlessRawUa && applyHeadlessStealth(child, this.headlessRawUa).catch(() => {}),
      ]).then(() => { this.attaching.delete(sessionId); });
      this.attaching.set(sessionId, ready);
    });
    session.on("Target.detachedFromTarget", ({ sessionId }) => {
      if (typeof sessionId === "string") this.detachOopif(sessionId);
    });
    session.on("Page.frameDetached", ({ frameId }) => {
      const frame = this.localFrames.get(String(frameId));
      if (frame?.session === session) this.dropLocalFrame(frame);
    });

    const options = { autoAttach: true, waitForDebuggerOnStart: false, flatten: true };
    await session.send("Target.setAutoAttach", {
      ...options, filter: [{ type: "iframe", exclude: false }],
    }, 5000).catch(() => session.send("Target.setAutoAttach", options, 5000).catch(() => {}));
  }

  private dropLocalFrame(frame: FrameHandle): void {
    frame.isolated.dispose();
    this.localFrames.delete(frame.frameId);
  }

  private detachOopif(sessionId: string): void {
    const frame = this.oopifs.get(sessionId);
    if (!frame) return;
    this.oopifs.delete(sessionId);
    this.attaching.delete(sessionId);
    for (const child of this.oopifs.values()) {
      if (child.parentSessionId === sessionId) this.detachOopif(child.sessionId);
    }
    for (const child of this.localFrames.values()) {
      if (child.sessionId === sessionId) this.dropLocalFrame(child);
    }
    frame.isolated.dispose();
    this.client.clearSessionListeners(sessionId);
  }

  // Same-site frames (including cross-origin frames) can share a renderer.
  // Page.getFrameTree is scoped to its session, so we never adopt another
  // tab's targets from a browser-wide Target.getTargets listing.
  async childFrames(): Promise<FrameHandle[]> {
    // Include descendants attached during parent initialization, without
    // waiting indefinitely for a page that continuously creates new frames.
    const deadline = Date.now() + 5000;
    while (this.attaching.size && Date.now() < deadline) await Promise.all(this.attaching.values());
    const roots = [this.session, ...Array.from(this.oopifs.values(), (f) => f.session)];
    await Promise.all(roots.map(async (session) => {
      const result = await session.send<{ frameTree: FrameTree }>("Page.getFrameTree", {}, 4000)
        .catch(() => undefined);
      const root = result?.frameTree;
      const owner = this.oopifs.get(session.sessionId);
      if (!root || this.disposed || (session !== this.session && !owner)) return;
      if (owner) {
        owner.frameId = root.frame.id;
        owner.url = root.frame.url;
      }
      const seen = new Set<string>();
      const visit = ({ frame, childFrames }: FrameTree) => {
        seen.add(frame.id);
        const existing = this.localFrames.get(frame.id);
        if (existing?.session === session) {
          existing.url = frame.url;
        } else {
          if (existing) this.dropLocalFrame(existing);
          this.localFrames.set(frame.id, {
            frameIndex: ++this.frameCounter, frameId: frame.id, url: frame.url,
            session, sessionId: session.sessionId, localChild: true,
            isolated: new IsolatedWorldManager(session, frame.id),
          });
        }
        childFrames?.forEach(visit);
      };
      root.childFrames?.forEach(visit);
      for (const f of this.localFrames.values()) {
        if (f.session === session && !seen.has(f.frameId)) this.dropLocalFrame(f);
      }
    }));
    return [...this.oopifs.values(), ...this.localFrames.values()];
  }

  getOopifByFrameIndex(frameIndex: number): OopifTarget | undefined {
    for (const f of this.oopifs.values()) if (f.frameIndex === frameIndex) return f;
    return undefined;
  }

  getChildFrame(frameIndex: number): FrameHandle | undefined {
    for (const f of this.localFrames.values()) if (f.frameIndex === frameIndex) return f;
    return this.getOopifByFrameIndex(frameIndex);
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
    for (const o of [...this.oopifs.values(), ...this.localFrames.values()]) {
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
    this.attaching.clear();
    for (const f of this.localFrames.values()) this.dropLocalFrame(f);
    this.client.clearSessionListeners(this.sessionId);
  }
}
