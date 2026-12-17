import type { BrowserLifecycle } from "../browser/lifecycle.ts";
import { type ToolResult } from "../page/actions.ts";
export interface BrowserFetchInput {
    url: string;
    method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
    headers?: Record<string, string>;
    body?: string | Record<string, unknown>;
    use_cookies?: boolean;
    format?: "auto" | "json" | "markdown" | "text" | "raw";
    pick?: string;
    max_items?: number;
    escalate?: boolean;
    max_chars?: number;
}
/**
 * Modular Tier-0 zero-browser HTTP fetch with Chromium cookie-bridge,
 * site CSRF adapters, JSON projection, and optional Tier-1 browser escalation.
 */
export declare function executeFetch(lifecycle: BrowserLifecycle, input: BrowserFetchInput, mcpSessionId?: string): Promise<ToolResult>;
