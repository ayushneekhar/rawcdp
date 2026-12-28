import type { BrowserLifecycle } from "../browser/lifecycle.ts";
import {
  executeAct,
  executeInspect,
  executeNet,
  executeSession,
  executeTabs,
  type BrowserActInput,
  type BrowserInspectInput,
  type BrowserNetInput,
  type BrowserSessionInput,
  type BrowserTabsInput,
  type ToolResult,
} from "../page/actions.ts";
import type { BrowserFetchInput } from "../tier0/fetch.ts";

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

/**
 * Ultra-lean 5-Tool MCP Surface (~720 schema tokens total vs ~4,500 tokens for Playwright MCP).
 */
export const CORE_MCP_TOOLS: McpToolDefinition[] = [
  {
    name: "browser_act",
    description:
      "Batch 1..N steps in 1 turn; returns inline +/-/~ diff or XHR JSON. target='@eN'|'@fNeM'|{role,name,placeholder,text,css,label}. Step params: goto(url), click(target), click_xy(x,y), dblclick(target), dblclick_xy(x,y), drag(from,to), type(target,text,clear?,submit?), type_secret(target,secret_file,submit?), press(key), select(target,value|label), hover(target), scroll(direction,pages?), upload(target,files) for file inputs or Browse buttons across frames, wait(text|url_contains|selector|ms), wait_net(url_pattern), wait_download(filename_pattern?), capture_net(url_pattern,pick?), extract(mode|selector), eval(js), back|forward|reload, screenshot(annotate?).",
    inputSchema: {
      type: "object",
      required: ["steps"],
      properties: {
        tab_id: { type: "string" },
        mode: { type: "string", enum: ["gui", "headless"] },
        steps: { type: "array", minItems: 1, items: { type: "object", required: ["op"], additionalProperties: true } },
        capture_net: { type: "object", required: ["url_pattern"], properties: { url_pattern: { type: "string" }, pick: { type: "string" }, max_items: { type: "number" } } },
        on_dialog: { type: "object", properties: { action: { type: "string", enum: ["accept", "dismiss"] }, prompt_text: { type: "string" } } },
        return: { type: "string", enum: ["diff", "digest", "net", "net+diff", "none"] },
        settle_ms: { type: "number" },
        max_chars: { type: "number" },
      },
    },
  },
  {
    name: "browser_inspect",
    description:
      "Inline inspect: @eN and child-frame @fNeM digest, find(query), extract(text|markdown|table|links|webmcp), or screenshot(annotate=true).",
    inputSchema: {
      type: "object",
      properties: {
        tab_id: { type: "string" },
        view: { type: "string", enum: ["digest", "find", "text", "markdown", "table", "links", "webmcp", "screenshot"] },
        scope: { type: "string" },
        query: { type: "string" },
        annotate: { type: "boolean" },
        max_chars: { type: "number" },
        save_to: { type: "string" },
      },
    },
  },
  {
    name: "browser_net",
    description: "Inspect/project(pick) captured XHR/fetch JSON or set block_assets(none|media|strict).",
    inputSchema: {
      type: "object",
      required: ["action"],
      properties: {
        tab_id: { type: "string" },
        action: { type: "string", enum: ["list", "get", "clear", "block_assets"] },
        url_pattern: { type: "string" },
        index: { type: "number" },
        pick: { type: "string" },
        block_assets: { type: "string", enum: ["none", "media", "strict"] },
        max_chars: { type: "number" },
        save_to: { type: "string" },
      },
    },
  },
  {
    name: "browser_tabs",
    description: "List, open, focus, close tabs, or fanout parallel multi-URL scrapes.",
    inputSchema: {
      type: "object",
      required: ["action"],
      properties: {
        action: { type: "string", enum: ["list", "open", "focus", "close", "fanout"] },
        tab_id: { type: "string" },
        url: { type: "string" },
        urls: { type: "array", items: { type: "string" } },
        extract: { type: "string", enum: ["digest", "text", "markdown", "table", "links"] },
        capture_net: { type: "object" },
        block_assets: { type: "string", enum: ["none", "media", "strict"] },
        concurrency: { type: "number" },
      },
    },
  },
  {
    name: "browser_session",
    description:
      "Browser lifecycle: status, wake, sleep(Browser.close), handoff_gui, handoff_remote(remote interactive human handoff), cookies(redacted), diagnostics.",
    inputSchema: {
      type: "object",
      required: ["action"],
      properties: {
        action: {
          type: "string",
          enum: ["status", "wake", "sleep", "handoff_gui", "handoff_remote", "cookies", "diagnostics"],
        },
        mode: { type: "string", enum: ["gui", "headless"] },
        idle_timeout_sec: { type: "number" },
        domain: { type: "string" },
        tab_id: { type: "string" },
        reason: { type: "string" },
        timeout_sec: { type: "number" },
        wait_sec: { type: "number" },
      },
    },
  },
];

export const FETCH_MCP_TOOL: McpToolDefinition = {
  name: "browser_fetch",
  description:
    "Tier-0 zero-browser HTTP fetch with profile cookies + CSRF adapters, JSON pick, and optional escalate=true browser fallback.",
  inputSchema: {
    type: "object",
    required: ["url"],
    properties: {
      url: { type: "string" },
      method: { type: "string", enum: ["GET", "POST", "PUT", "PATCH", "DELETE"] },
      headers: { type: "object" },
      body: {},
      use_cookies: { type: "boolean" },
      format: { type: "string", enum: ["auto", "json", "markdown", "text", "raw"] },
      pick: { type: "string" },
      escalate: { type: "boolean" },
      max_chars: { type: "number" },
    },
  },
};

export function getMcpTools(enableFetch = false): McpToolDefinition[] {
  return enableFetch ? [...CORE_MCP_TOOLS, FETCH_MCP_TOOL] : CORE_MCP_TOOLS;
}

export async function dispatchToolCall(
  lifecycle: BrowserLifecycle,
  name: string,
  args: Record<string, unknown>,
  mcpSessionId?: string
): Promise<ToolResult> {
  lifecycle.touchActivity();
  switch (name) {
    case "browser_act":
      return executeAct(lifecycle, args as unknown as BrowserActInput, mcpSessionId);
    case "browser_inspect":
      return executeInspect(lifecycle, args as unknown as BrowserInspectInput, mcpSessionId);
    case "browser_net":
      return executeNet(lifecycle, args as unknown as BrowserNetInput, mcpSessionId);
    case "browser_tabs":
      return executeTabs(lifecycle, args as unknown as BrowserTabsInput, mcpSessionId);
    case "browser_session":
      return executeSession(lifecycle, args as unknown as BrowserSessionInput, mcpSessionId);
    case "browser_fetch": {
      const { executeFetch } = await import("../tier0/fetch.ts");
      return executeFetch(lifecycle, args as unknown as BrowserFetchInput, mcpSessionId);
    }
    default:
      return { text: `Unknown tool: ${name}`, isError: true };
  }
}

export function toMcpToolResponse(res: ToolResult): {
  content: Array<
    | { type: "text"; text: string }
    | { type: "image"; data: string; mimeType: string }
  >;
  isError?: boolean;
} {
  const content: Array<
    | { type: "text"; text: string }
    | { type: "image"; data: string; mimeType: string }
  > = [{ type: "text", text: res.text }];
  if (res.image) {
    content.push({
      type: "image",
      data: res.image.dataBase64,
      mimeType: res.image.mimeType,
    });
  }
  return res.isError ? { content, isError: true } : { content };
}
