import type { TabController } from "../browser/tab.ts";
import { type KeyModifierInput } from "../cdp/input.ts";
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
export type HandoffInputEvent = {
    type: "click";
    x: number;
    y: number;
    button?: MouseButton;
    clickCount?: number;
    modifiers?: KeyModifierInput;
} | {
    type: "mousedown";
    x: number;
    y: number;
    button?: MouseButton;
    clickCount?: number;
    modifiers?: KeyModifierInput;
} | {
    type: "mousemove";
    x: number;
    y: number;
    button?: MouseButton | "none";
    buttons?: number;
    modifiers?: KeyModifierInput;
} | {
    type: "mouseup";
    x: number;
    y: number;
    button?: MouseButton;
    clickCount?: number;
    modifiers?: KeyModifierInput;
} | {
    type: "wheel";
    x: number;
    y: number;
    deltaX?: number;
    deltaY?: number;
    modifiers?: KeyModifierInput;
} | {
    type: "text";
    text: string;
} | {
    type: "key";
    key: string;
    code?: string;
    modifiers?: KeyModifierInput;
} | {
    type: "back";
} | {
    type: "forward";
} | {
    type: "reload";
    ignoreCache?: boolean;
};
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
export declare class HandoffError extends Error {
    readonly statusCode: number;
    constructor(statusCode: number, message: string);
}
export declare function extractDomain(url: string): string;
/**
 * Returns true when URL origin (scheme + host + port) or pathname changed materially.
 */
export declare function hasMaterialUrlChange(prevUrl: string, nextUrl: string): boolean;
/**
 * Parse pixel width/height from a base64 JPEG header (SOF0/SOF1/SOF2).
 * Zero dependencies; inspects only the leading bytes.
 */
export declare function parseJpegDimensions(b64: string): {
    width: number;
    height: number;
} | null;
/**
 * Validates and normalizes an incoming input event without EVER echoing secret text/keys in errors.
 */
export declare function validateHandoffInputEvent(raw: unknown): HandoffInputEvent;
export declare class HandoffManager {
    private readonly host;
    private readonly sessions;
    private readonly activeByTab;
    private readonly maxConcurrent;
    private readonly pollIntervalMs;
    private readonly initialFrameFallbackMs;
    private readonly webhookTimeoutMs;
    private readonly fetchImpl;
    private readonly pendingWebhooks;
    constructor(host: HandoffLifecycleHost, opts?: HandoffManagerOptions);
    get activeCount(): number;
    hasActiveForTab(tabId: string): boolean;
    getListenerCount(id: string): number;
    /**
     * Lists currently active handoff sessions (or all retained sessions if includeEnded=true).
     */
    list(includeEnded?: boolean): HandoffSessionSummary[];
    get(id: string): HandoffSessionSummary | undefined;
    getLatestFrame(id: string): HandoffFrame | null;
    start(opts?: HandoffStartOptions): Promise<HandoffSessionSummary>;
    subscribe(id: string, listener: HandoffStreamListener): () => void;
    dispatchInput(id: string, eventsInput: HandoffInputEvent | HandoffInputEvent[] | unknown): Promise<void>;
    complete(id: string, status: "done" | "cancelled", note?: string): Promise<HandoffSessionSummary>;
    waitForCompletion(id: string, waitMs: number): Promise<HandoffWaitResult>;
    handleTabClosed(targetId: string): Promise<void>;
    handleBrowserDisconnected(): Promise<void>;
    disposeAll(): Promise<void>;
    /** @internal await in-flight fire-and-forget webhooks (useful in tests) */
    flushWebhooks(): Promise<void>;
    private markTimedOutWait;
    private parseTimeoutSec;
    private parseQuality;
    private parseMaxWidth;
    private toSummary;
    private attachSessionListeners;
    private applyObservedUrl;
    private scheduleNavRefresh;
    private scheduleExpiry;
    private startMetadataPolling;
    private scheduleInitialFrameFallback;
    private captureInitialFallbackFrame;
    private readInitialLayoutViewport;
    /**
     * Refreshes URL, title, viewport, and captcha_rect using stealth isolated-world eval
     * (strictly zero Runtime.enable).
     */
    private refreshMetadata;
    private executeSingleInput;
    private finishSession;
    private cleanupSessionResources;
    private pruneEndedSessions;
    private emitState;
    private emitFrame;
    private resolveWebhookConfig;
    private fireWebhook;
}
