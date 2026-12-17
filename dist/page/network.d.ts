import type { CdpSession } from "../cdp/client.ts";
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
/**
 * Lightweight dot/bracket JSON projector (`pick`):
 * Examples:
 * - `"data.items"`
 * - `"response.snippets[].data.{name: name.text, price: normal_price.text}"`
 * - `"items[0:5].{title, price}"`
 * - `"results[].name"`
 */
export declare function projectJson(data: unknown, pick?: string, maxItems?: number): unknown;
export declare function summarizeJsonShape(val: unknown, depth?: number): unknown;
/**
 * Per-tab XHR/Fetch JSON ring buffer, settle in-flight tracker, and C++ asset blocker.
 * Uses Network.enable — completely independent of Runtime.enable!
 */
export declare class NetworkTap {
    private readonly session;
    private readonly entries;
    private readonly inFlight;
    private readonly waiters;
    private readonly unsubs;
    private seq;
    private blockMode;
    constructor(session: CdpSession);
    get currentBlockMode(): AssetBlockMode;
    enable(): Promise<void>;
    dispose(): void;
    setBlockAssets(mode: AssetBlockMode): Promise<AssetBlockMode>;
    /**
     * Count of genuinely active non-polling/non-SSE/non-analytics requests open < 3000ms.
     */
    getActiveSettleCount(now?: number): number;
    clear(): void;
    list(urlPattern?: string): CapturedNetEntry[];
    getByIndex(index: number): CapturedNetEntry | undefined;
    latestMatching(urlPattern: string, sinceMs?: number): CapturedNetEntry | undefined;
    waitForResponse(opts: {
        urlPattern: string;
        status?: number;
        timeoutMs?: number;
        sinceMs?: number;
    }): Promise<CapturedNetEntry>;
    private captureBody;
}
