import type { HandoffSessionSummary } from "./handoff.ts";
/**
 * Renders a self-contained dark-mode HTML5 mobile & desktop remote browser viewer.
 * Zero external dependencies; authenticates API calls via Bearer token from `?token=`
 * (immediately scrubbed from address bar) or same-origin reverse-proxy auth.
 */
export declare function renderHandoffViewerHtml(summary: HandoffSessionSummary): string;
