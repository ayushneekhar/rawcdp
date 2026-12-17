import type { TabController } from "../browser/tab.ts";
import type { CdpSession } from "../cdp/client.ts";
import type { IsolatedWorldManager } from "../cdp/isolated-eval.ts";
import type { ExtractedElement } from "./diff.ts";
export interface SemanticLocator {
    role?: string;
    name?: string;
    placeholder?: string;
    text?: string;
    css?: string;
    label?: string;
    index?: number;
}
export type TargetSpec = string | SemanticLocator;
export interface ResolvedTarget {
    label: string;
    frameIndex: number;
    session: CdpSession;
    isolated: IsolatedWorldManager;
    cssPath?: string;
    backendNodeId?: number;
    ref?: string;
    element?: ExtractedElement;
}
/**
 * Resolves either a snapshot ref (`@e3`, `@f1e2`) or a live semantic locator
 * (`{ role, name, placeholder, text, css, label, index }`) between batch steps.
 */
export declare function resolveTarget(tab: TabController, target: TargetSpec, opts?: {
    allowRefresh?: boolean;
}): Promise<ResolvedTarget>;
