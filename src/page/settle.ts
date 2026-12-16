import type { TabController } from "../browser/tab.ts";

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Smart SPA settle after mutating actions:
 * 1. Waits for genuine in-flight non-WS/non-SSE/non-beacon/non-analytics requests (<3s) == 0.
 * 2. Runs a lightweight isolated-world MutationObserver waiting for `quietMs` (120ms) of DOM stillness.
 * Hard-capped at `maxSettleMs` (default 1500ms) so polling SPAs never hang.
 */
export async function waitForSmartSettle(
  tab: TabController,
  opts: { maxSettleMs?: number; quietMs?: number } = {}
): Promise<{ settledMs: number; timedOut: boolean }> {
  const maxSettleMs = Math.max(100, Math.min(opts.maxSettleMs ?? 1500, 10_000));
  const quietMs = opts.quietMs ?? 120;
  const t0 = performance.now();
  const deadline = Date.now() + maxSettleMs;

  // Phase 1: wait for short-lived in-flight API/navigation requests (capped to 65% of budget)
  const netDeadline = Date.now() + Math.floor(maxSettleMs * 0.65);
  while (Date.now() < netDeadline) {
    if (tab.network.getActiveSettleCount() === 0) break;
    await sleep(30);
  }

  // Phase 2: isolated-world DOM MutationObserver quiet window
  const remaining = Math.max(80, deadline - Date.now());
  try {
    const settled = await tab.isolated.evaluate<boolean>(
      `new Promise((resolve) => {
        const quiet = ${quietMs};
        const maxWait = ${remaining};
        let quietTimer = null;
        let done = false;
        const finish = (ok) => {
          if (done) return;
          done = true;
          clearTimeout(quietTimer);
          clearTimeout(hardTimer);
          try { obs.disconnect(); } catch {}
          resolve(ok);
        };
        const reset = () => {
          clearTimeout(quietTimer);
          quietTimer = setTimeout(() => finish(true), quiet);
        };
        const obs = new MutationObserver(() => reset());
        if (document.documentElement) {
          obs.observe(document.documentElement, {
            subtree: true,
            childList: true,
            attributes: true,
            characterData: false,
            attributeFilter: ["class", "style", "disabled", "aria-busy", "aria-expanded", "hidden"],
          });
        }
        const hardTimer = setTimeout(() => finish(false), maxWait);
        reset();
      })`,
      { timeoutMs: remaining + 1500 }
    );
    return {
      settledMs: Math.round(performance.now() - t0),
      timedOut: !settled,
    };
  } catch {
    // Navigation may have swapped execution context mid-settle
    await sleep(Math.min(120, remaining));
    return {
      settledMs: Math.round(performance.now() - t0),
      timedOut: false,
    };
  }
}
