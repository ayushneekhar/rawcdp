import type { BrowserLifecycle } from "../browser/lifecycle.ts";
import { type ToolResult } from "../page/actions.ts";
export interface McpToolDefinition {
    name: string;
    description: string;
    inputSchema: Record<string, unknown>;
}
/**
 * Ultra-lean 5-Tool MCP Surface (~720 schema tokens total vs ~4,500 tokens for Playwright MCP).
 */
export declare const CORE_MCP_TOOLS: McpToolDefinition[];
export declare const FETCH_MCP_TOOL: McpToolDefinition;
export declare function getMcpTools(enableFetch?: boolean): McpToolDefinition[];
export declare function dispatchToolCall(lifecycle: BrowserLifecycle, name: string, args: Record<string, unknown>, mcpSessionId?: string): Promise<ToolResult>;
export declare function toMcpToolResponse(res: ToolResult): {
    content: Array<{
        type: "text";
        text: string;
    } | {
        type: "image";
        data: string;
        mimeType: string;
    }>;
    isError?: boolean;
};
