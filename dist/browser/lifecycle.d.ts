import { CdpClient } from "../cdp/client.ts";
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
    browser?: {
        name: string;
        kind: string;
        path: string;
        product?: string;
    };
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
    cdpStats?: {
        commandCount: number;
        pendingCount: number;
        runtimeEnableAttempts: number;
    };
}
/**
 * Inspects Chromium's SingletonLock in userDataDir.
 * - Dead PID on local host -> cleans stale SingletonLock/Socket/Cookie safely.
 * - Live PID -> returns { alive: true, pid }.
 */
export declare function inspectSingletonLock(userDataDir: string): {
    exists: boolean;
    alive: boolean;
    pid?: number;
    cleaned: boolean;
};
export declare class BrowserLifecycle {
    readonly config: PilotConfig;
    readonly downloads: DownloadManager;
    readonly handoff: HandoffManager;
    private client?;
    private child?;
    private browserInfo?;
    private productVersion?;
    private rawUserAgent?;
    private currentMode;
    private externalOwner;
    private browserStartedAt?;
    private readonly daemonStartedAt;
    private lastActivityAt;
    private waitingForHuman;
    private readonly idleInhibitors;
    private readonly tabs;
    private readonly attachingTabs;
    private readonly mcpSessionTabs;
    private activeTabId?;
    private lifecycleMutex;
    private tabAssignMutex;
    private idleTimer?;
    private clientUnsubs;
    private shuttingDown;
    private readonly syncExitHandler;
    constructor(config: PilotConfig, handoffOpts?: HandoffManagerOptions);
    get isRunning(): boolean;
    get mode(): BrowserMode;
    get isExternalOwner(): boolean;
    get cdpClient(): CdpClient | undefined;
    touchActivity(): void;
    getTab(targetId: string): TabController | undefined;
    get isIdleInhibited(): boolean;
    get hasIdleTimerRunning(): boolean;
    inhibitIdle(key: string): void;
    releaseIdle(key: string): void;
    isIdleSleepEligible(now?: number): boolean;
    /**
     * Attach an already-connected CdpClient (e.g. custom CdpTransport or MockTransport).
     */
    attachCdpClient(client: CdpClient, opts?: {
        externalOwner?: boolean;
        product?: string;
        userAgent?: string;
    }): Promise<void>;
    setWaitingForHuman(waiting: boolean): void;
    setIdleTimeout(seconds: number): void;
    private withMutex;
    private withTabAssignMutex;
    ensureBrowser(requestedMode?: BrowserMode): Promise<CdpClient>;
    private spawnPipeBrowser;
    private spawnWsBrowser;
    private attachClient;
    private handleDisconnect;
    /**
     * Resolve or create the right TabController:
     * - Explicit `tabId`: attaches to that exact targetId.
     * - `mcpSessionId` (Streamable HTTP concurrency): binds each MCP session to its own dedicated tab!
     * - Default: attaches to active/first page tab or opens a new one.
     */
    resolveTab(opts?: {
        tabId?: string;
        mcpSessionId?: string;
        mode?: BrowserMode;
    }): Promise<TabController>;
    listPageTargets(): Promise<Array<{
        targetId: string;
        url: string;
        title: string;
        attached: boolean;
        active: boolean;
    }>>;
    attachTabById(targetId: string, daemonOwned: boolean): Promise<TabController>;
    createTab(url?: string, opts?: {
        enforceCap?: boolean;
    }): Promise<TabController>;
    focusTab(targetId: string): Promise<TabController>;
    closeTab(targetId: string): Promise<boolean>;
    releaseMcpSession(mcpSessionId: string): Promise<void>;
    private enforceTabCap;
    /**
     * Cleanly closes daemon-owned browser via CDP `Browser.close` (flushing cookies & removing SingletonLock).
     * If attached to a user's external browser (`externalOwner = true`), disconnects without killing it.
     */
    sleep(): Promise<{
        closed: boolean;
        externalOwner: boolean;
        elapsedMs: number;
    }>;
    /**
     * Seamless headless -> GUI handoff for CAPTCHA / 2FA / manual sign-in.
     * If already in GUI mode, 0ms instant handoff.
     */
    handoffGui(tabId?: string): Promise<{
        mode: BrowserMode;
        handoffMs: number;
        url: string;
        rdpReady: boolean;
    }>;
    getStatus(): Promise<SessionStatus>;
    getCookiesSummary(domainFilter?: string): Promise<{
        total: number;
        domains: Array<{
            domain: string;
            count: number;
            secure: number;
            httpOnly: number;
        }>;
    }>;
    shutdown(): Promise<void>;
    private startIdleWatchdog;
    private killChildQuietly;
}
