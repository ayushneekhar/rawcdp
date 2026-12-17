import type { TabController } from "../browser/tab.ts";
/**
 * Smart SPA settle after mutating actions:
 * 1. Waits for genuine in-flight non-WS/non-SSE/non-beacon/non-analytics requests (<3s) == 0.
 * 2. Runs a lightweight isolated-world MutationObserver waiting for `quietMs` (120ms) of DOM stillness.
 * Hard-capped at `maxSettleMs` (default 1500ms) so polling SPAs never hang.
 */
export declare function waitForSmartSettle(tab: TabController, opts?: {
    maxSettleMs?: number;
    quietMs?: number;
}): Promise<{
    settledMs: number;
    timedOut: boolean;
}>;
