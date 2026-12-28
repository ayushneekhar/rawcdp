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
export declare class OcclusionError extends Error {
    readonly targetLabel: string;
    readonly blockerDescription: string;
    constructor(targetLabel: string, blockerDescription: string);
}
/**
 * Playwright-grade Actionability Gate:
 * 1. Presence & visibility poll (50ms cadence up to timeoutMs)
 * 2. Scroll into center of viewport
 * 3. 2-rAF bounding-box stability check (<= 2px delta across frames)
 * 4. Enabled / editable check
 * 5. `document.elementsFromPoint()` occlusion check across center + 4 inset points,
 *    failing fast with exact blocking element identity if occluded!
 */
export declare function ensureActionable(tab: TabController, target: TargetSpec, opts?: {
    resolved?: ResolvedTarget;
    requireEditable?: boolean;
    timeoutMs?: number;
    checkOcclusion?: boolean;
}): Promise<ActionablePoint>;
