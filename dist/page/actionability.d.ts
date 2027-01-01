import type { TabController } from "../browser/tab.ts";
import { type RectBox } from "../cdp/input.ts";
import { type ResolvedTarget, type TargetSpec } from "./resolver.ts";
export interface ActionablePoint {
    resolved: ResolvedTarget;
    focusedContentEditable?: boolean;
    box: RectBox;
    x: number;
    y: number;
}
export interface OcclusionDetails {
    blockerTag?: string;
    blockerRole?: string;
    blockerText?: string;
    blockerId?: string;
    blockerClasses?: string[];
    blockerSelector?: string;
    blockerRef?: string;
    dialogSummary?: string;
    dialogRefs?: string[];
}
export declare class OcclusionError extends Error {
    readonly targetLabel: string;
    readonly blockerDescription: string;
    readonly details?: OcclusionDetails | undefined;
    constructor(targetLabel: string, blockerDescription: string, details?: OcclusionDetails | undefined);
}
export declare class StaleRefError extends Error {
    readonly ref: string;
    readonly candidates?: string[] | undefined;
    constructor(ref: string, message: string, candidates?: string[] | undefined);
}
export declare class DisabledElementError extends Error {
    readonly targetLabel: string;
    readonly validationHints?: string[] | undefined;
    constructor(targetLabel: string, message: string, validationHints?: string[] | undefined);
}
/**
 * Playwright-grade Actionability Gate:
 * 1. Presence & visibility poll (with detached-ref auto-re-resolve via stored metadata)
 * 2. Scroll into center of viewport (with sticky-header retry & settle)
 * 3. 2-rAF bounding-box stability check (<= 2px delta across frames)
 * 4. Enabled / editable check (with brief enablement settle + validation diagnostics)
 * 5. `document.elementsFromPoint()` occlusion check across center + 4 inset points,
 *    retrying once after layout settle and returning rich blocker + topmost dialog diagnostics.
 */
export declare function ensureActionable(tab: TabController, target: TargetSpec, opts?: {
    resolved?: ResolvedTarget;
    requireEditable?: boolean;
    timeoutMs?: number;
    disabledTimeoutMs?: number;
    checkOcclusion?: boolean;
}): Promise<ActionablePoint>;
