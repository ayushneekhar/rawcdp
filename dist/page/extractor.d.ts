import type { TabController } from "../browser/tab.ts";
import type { PageDigestSnapshot } from "./diff.ts";
export interface ExtractSnapshotResult {
    snapshot: PageDigestSnapshot;
    bodySnippet: string;
}
/**
 * Hybrid 15-25ms Extractor:
 * 1. Isolated-world JS walker on main frame (+ open Shadow DOM + non-ARIA cursor:pointer clickables)
 * 2. Parallel isolated-world walk on each local or out-of-process child frame (`@fNeM`)
 * 3. Selective CDP closed-Shadow fallback only when closed shadow candidates are present
 */
export declare function extractPageSnapshot(tab: TabController, opts?: {
    scope?: string;
    maxElements?: number;
    pierceClosedShadow?: boolean;
}): Promise<ExtractSnapshotResult>;
/**
 * Structured content extractors: text, markdown, table, links, find, webmcp.
 */
export declare function extractStructuredContent(tab: TabController, mode: "text" | "markdown" | "table" | "links" | "find" | "webmcp", opts?: {
    scope?: string;
    query?: string;
    maxChars?: number;
}): Promise<string>;
/**
 * Capture a compact JPEG screenshot (optionally with crisp Set-of-Mark @eN overlays
 * for <canvas>, maps, sliders, or visual verification).
 */
export declare function captureScreenshot(tab: TabController, opts?: {
    annotate?: boolean;
    quality?: number;
    fullPage?: boolean;
}): Promise<{
    dataBase64: string;
    mimeType: string;
    bytes: number;
    annotatedRefs: number;
}>;
