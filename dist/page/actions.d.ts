import type { BrowserLifecycle } from "../browser/lifecycle.ts";
import type { BrowserMode } from "../config.ts";
import { type AssetBlockMode } from "./network.ts";
import type { TargetSpec } from "./resolver.ts";
export interface CaptureNetSpec {
    url_pattern: string;
    pick?: string;
    max_items?: number;
    max_chars?: number;
}
export type ActStep = {
    op: "goto";
    url: string;
    wait_until?: "domcontentloaded" | "load" | "quiet";
} | {
    op: "click" | "dblclick";
    target: TargetSpec;
    button?: "left" | "right" | "middle";
    double?: boolean;
} | {
    op: "click_xy" | "dblclick_xy";
    x: number;
    y: number;
    button?: "left" | "right" | "middle";
    double?: boolean;
} | {
    op: "drag";
    from: TargetSpec | [number, number];
    to: TargetSpec | [number, number];
    steps?: number;
} | {
    op: "type";
    target: TargetSpec;
    text: string;
    clear?: boolean;
    submit?: boolean;
    keystrokes?: boolean;
} | {
    op: "type_secret";
    target: TargetSpec;
    secret_file: string;
    clear?: boolean;
    submit?: boolean;
    keystrokes?: boolean;
} | {
    op: "press";
    key: string;
} | {
    op: "select";
    target: TargetSpec;
    value?: string;
    label?: string;
} | {
    op: "hover";
    target: TargetSpec;
} | {
    op: "scroll";
    direction?: "down" | "up" | "left" | "right";
    pages?: number;
    target?: TargetSpec;
} | {
    op: "upload";
    target: TargetSpec;
    files: string[];
} | {
    op: "wait";
    text?: string;
    url_contains?: string;
    selector?: string;
    ms?: number;
    timeout_ms?: number;
} | {
    op: "wait_net";
    url_pattern: string;
    status?: number;
    timeout_ms?: number;
} | {
    op: "wait_download";
    filename_pattern?: string;
    timeout_ms?: number;
} | {
    op: "capture_net";
    url_pattern: string;
    pick?: string;
    max_items?: number;
    max_chars?: number;
} | {
    op: "extract";
    mode?: "text" | "markdown" | "table" | "links" | "webmcp";
    selector?: string;
    attr?: string;
    all?: boolean;
} | {
    op: "eval";
    js: string;
} | {
    op: "back";
} | {
    op: "forward";
} | {
    op: "reload";
    ignore_cache?: boolean;
} | {
    op: "screenshot";
    annotate?: boolean;
    full_page?: boolean;
    save_to?: string;
};
export interface BrowserActInput {
    tab_id?: string;
    mode?: BrowserMode;
    steps: ActStep[];
    capture_net?: CaptureNetSpec;
    on_dialog?: {
        action: "accept" | "dismiss";
        prompt_text?: string;
    };
    return?: "diff" | "digest" | "net" | "net+diff" | "none";
    settle_ms?: number;
    max_chars?: number;
}
export interface ToolResult {
    text: string;
    image?: {
        dataBase64: string;
        mimeType: string;
    };
    isError?: boolean;
}
export declare function executeAct(lifecycle: BrowserLifecycle, input: BrowserActInput, mcpSessionId?: string): Promise<ToolResult>;
export interface BrowserInspectInput {
    tab_id?: string;
    view?: "digest" | "find" | "text" | "markdown" | "table" | "links" | "webmcp" | "screenshot";
    scope?: "auto" | "main" | "full" | string;
    query?: string;
    annotate?: boolean;
    full_page?: boolean;
    max_chars?: number;
    save_to?: string;
}
export declare function executeInspect(lifecycle: BrowserLifecycle, input: BrowserInspectInput, mcpSessionId?: string): Promise<ToolResult>;
export interface BrowserNetInput {
    tab_id?: string;
    action: "list" | "get" | "clear" | "block_assets";
    url_pattern?: string;
    index?: number;
    pick?: string;
    max_items?: number;
    max_chars?: number;
    save_to?: string;
    block_assets?: AssetBlockMode;
}
export declare function executeNet(lifecycle: BrowserLifecycle, input: BrowserNetInput, mcpSessionId?: string): Promise<ToolResult>;
export interface BrowserTabsInput {
    action: "list" | "open" | "focus" | "close" | "fanout";
    tab_id?: string;
    url?: string;
    urls?: string[];
    extract?: "digest" | "text" | "markdown" | "table" | "links";
    capture_net?: CaptureNetSpec;
    block_assets?: AssetBlockMode;
    concurrency?: number;
    max_chars_per_url?: number;
}
export declare function executeTabs(lifecycle: BrowserLifecycle, input: BrowserTabsInput, _mcpSessionId?: string): Promise<ToolResult>;
export interface BrowserSessionInput {
    action: "status" | "wake" | "sleep" | "handoff_gui" | "handoff_remote" | "cookies" | "diagnostics";
    mode?: BrowserMode;
    idle_timeout_sec?: number;
    domain?: string;
    tab_id?: string;
    reason?: string;
    timeout_sec?: number;
    wait_sec?: number;
}
export declare function executeSession(lifecycle: BrowserLifecycle, input: BrowserSessionInput, mcpSessionId?: string): Promise<ToolResult>;
