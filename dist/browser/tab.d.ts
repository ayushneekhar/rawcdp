import type { CdpClient, CdpSession } from "../cdp/client.ts";
import { IsolatedWorldManager } from "../cdp/isolated-eval.ts";
import { NetworkTap } from "../page/network.ts";
import type { ExtractedElement, PageDigestSnapshot } from "../page/diff.ts";
import { SecretRedactor } from "../page/secret.ts";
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
export declare class TabController {
    readonly client: CdpClient;
    readonly targetId: string;
    readonly sessionId: string;
    readonly daemonOwned: boolean;
    private readonly headlessRawUa?;
    private readonly enableWebMcp;
    readonly session: CdpSession;
    readonly isolated: IsolatedWorldManager;
    readonly network: NetworkTap;
    readonly oopifs: Map<string, OopifTarget>;
    readonly webMcpTools: Map<string, WebMcpToolInfo>;
    readonly refMap: Map<string, ExtractedElement>;
    readonly secretRedactor: SecretRedactor;
    url: string;
    title: string;
    lastSnapshot?: PageDigestSnapshot;
    lastUsedAt: number;
    nextDialogPolicy?: DialogPolicy;
    activeOps: number;
    private readonly pendingDialogs;
    private readonly pendingPopups;
    private readonly unsubs;
    private frameCounter;
    private readonly localFrames;
    private readonly attaching;
    private queueTail;
    private disposed;
    constructor(client: CdpClient, targetId: string, sessionId: string, daemonOwned: boolean, headlessRawUa?: string | undefined, enableWebMcp?: boolean);
    get isDisposed(): boolean;
    init(): Promise<void>;
    private watchFrames;
    private dropLocalFrame;
    private detachOopif;
    childFrames(): Promise<FrameHandle[]>;
    getOopifByFrameIndex(frameIndex: number): OopifTarget | undefined;
    getChildFrame(frameIndex: number): FrameHandle | undefined;
    recordPopup(tabId: string, url: string): void;
    drainDialogs(): string[];
    drainPopups(): PopupNotice[];
    updateSnapshot(snap: PageDigestSnapshot): void;
    getAllFrameUrls(): string[];
    /**
     * Serialize operations targeting THIS tab while allowing other tabs to run concurrently.
     */
    enqueue<T>(fn: () => Promise<T>): Promise<T>;
    dispose(): void;
}
