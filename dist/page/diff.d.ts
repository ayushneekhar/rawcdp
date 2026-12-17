export interface ExtractedElement {
    ref: string;
    frameIndex: number;
    frameId?: string;
    sessionId?: string;
    tag: string;
    role: string;
    name: string;
    placeholder?: string;
    label?: string;
    value?: string;
    href?: string;
    type?: string;
    checked?: boolean;
    disabled?: boolean;
    expanded?: boolean;
    selected?: boolean;
    required?: boolean;
    inMain?: boolean;
    nonAriaClickable?: boolean;
    closedShadow?: boolean;
    backendNodeId?: number;
    cssPath?: string;
    rect: {
        x: number;
        y: number;
        width: number;
        height: number;
    };
}
export interface PageDigestSnapshot {
    timestamp: number;
    url: string;
    title: string;
    scope: string;
    collapsedSummary: string[];
    headings: Array<{
        level: string;
        text: string;
    }>;
    alerts: string[];
    elements: ExtractedElement[];
    webMcpTools: Array<{
        name: string;
        description: string;
        frameId?: string;
    }>;
    frameCount: number;
    extractionMs: number;
    source: "isolated-js" | "hybrid-cdp";
}
export declare function formatElementLine(el: ExtractedElement): string;
export declare function renderDigest(snap: PageDigestSnapshot, maxChars?: number): string;
export interface DiffContext {
    dialogs?: string[];
    popups?: Array<{
        tabId: string;
        url: string;
    }>;
    downloads?: Array<{
        path?: string;
        filename: string;
        sizeBytes?: number;
        sha256?: string;
    }>;
}
/**
 * Compact inline `+` / `-` / `~` structural diff between previous and current page snapshots.
 * Returns ONLY what changed (URL, title, alerts, dialogs, popups, downloads, added/removed/changed refs).
 */
export declare function renderDiff(prev: PageDigestSnapshot | undefined, next: PageDigestSnapshot, ctx?: DiffContext, maxChars?: number): string;
