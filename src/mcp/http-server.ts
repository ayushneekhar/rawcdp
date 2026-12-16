import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { createServer as createNodeHttpServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { BrowserLifecycle } from "../browser/lifecycle.ts";
import { isLoopbackHost } from "../config.ts";
import { dispatchToolCall, getMcpTools, toMcpToolResponse } from "./tools.ts";

export const PACKAGE_VERSION = "0.1.0";
const SUPPORTED_PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];

export interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

/**
 * Constant-time Bearer token verification (hashes both sides to 32-byte SHA-256
 * before timingSafeEqual so token length cannot leak via timing).
 * Fail-closed: empty expectedToken always rejects.
 */
export function verifyBearerToken(authHeader: string | null | undefined, expectedToken: string): boolean {
  if (!expectedToken || expectedToken.length === 0) return false;
  if (!authHeader) return false;
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match?.[1]) return false;
  const presented = match[1].trim();
  if (!presented) return false;
  const a = createHash("sha256").update(presented).digest();
  const b = createHash("sha256").update(expectedToken).digest();
  return timingSafeEqual(a, b);
}

/**
 * Anti-DNS-rebinding Origin validation per MCP Streamable HTTP specification.
 * Requests without an Origin header (non-browser MCP clients / CLI) pass;
 * browser-originated requests MUST come from localhost / 127.0.0.1 / ::1.
 */
export function isOriginAllowed(origin: string | null | undefined, allowRemote = false): boolean {
  if (!origin) return true;
  if (allowRemote) return true;
  try {
    const parsed = new URL(origin);
    return isLoopbackHost(parsed.hostname);
  } catch {
    return false;
  }
}

export class McpJsonRpcRouter {
  private readonly sessions = new Map<string, { createdAt: number; lastSeenAt: number }>();
  private static readonly MAX_SESSIONS = 500;
  private static readonly SESSION_TTL_MS = 60 * 60 * 1000;

  constructor(private readonly lifecycle: BrowserLifecycle) {}

  get activeSessionCount(): number {
    return this.sessions.size;
  }

  hasSession(sessionId: string): boolean {
    return this.sessions.has(sessionId);
  }

  private evictStaleSessions(now = Date.now()): void {
    for (const [sid, meta] of this.sessions) {
      if (now - meta.lastSeenAt > McpJsonRpcRouter.SESSION_TTL_MS) {
        this.sessions.delete(sid);
        void this.lifecycle.releaseMcpSession(sid).catch(() => {});
      }
    }
    while (this.sessions.size >= McpJsonRpcRouter.MAX_SESSIONS) {
      const oldest = this.sessions.keys().next().value;
      if (!oldest) break;
      this.sessions.delete(oldest);
      void this.lifecycle.releaseMcpSession(oldest).catch(() => {});
    }
  }

  async deleteSession(sessionId: string): Promise<void> {
    this.sessions.delete(sessionId);
    await this.lifecycle.releaseMcpSession(sessionId);
  }

  async handleRpcMessage(
    msg: JsonRpcRequest,
    incomingSessionId?: string
  ): Promise<{ response: JsonRpcResponse | null; sessionId?: string }> {
    const id = msg.id ?? null;
    const isNotification = msg.id === undefined;

    if (!msg || typeof msg.method !== "string") {
      return {
        response: isNotification
          ? null
          : { jsonrpc: "2.0", id, error: { code: -32600, message: "Invalid Request" } },
      };
    }

    let sessionId = incomingSessionId;
    if (sessionId && this.sessions.has(sessionId)) {
      this.sessions.get(sessionId)!.lastSeenAt = Date.now();
    }

    switch (msg.method) {
      case "initialize": {
        this.evictStaleSessions();
        const requestedVer = String(
          (msg.params as { protocolVersion?: string } | undefined)?.protocolVersion ?? ""
        );
        const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(requestedVer)
          ? requestedVer
          : "2025-03-26";
        sessionId = randomUUID();
        this.sessions.set(sessionId, { createdAt: Date.now(), lastSeenAt: Date.now() });
        return {
          sessionId,
          response: {
            jsonrpc: "2.0",
            id,
            result: {
              protocolVersion,
              capabilities: { tools: { listChanged: false } },
              serverInfo: { name: "helium-pilot", version: PACKAGE_VERSION },
            },
          },
        };
      }

      case "notifications/initialized":
      case "notifications/cancelled":
        return { response: null, sessionId };

      case "ping":
        return { response: { jsonrpc: "2.0", id, result: {} }, sessionId };

      case "tools/list":
        return {
          response: {
            jsonrpc: "2.0",
            id,
            result: { tools: getMcpTools(this.lifecycle.config.enableFetchTool) },
          },
          sessionId,
        };

      case "resources/list":
        return { response: { jsonrpc: "2.0", id, result: { resources: [] } }, sessionId };

      case "prompts/list":
        return { response: { jsonrpc: "2.0", id, result: { prompts: [] } }, sessionId };

      case "tools/call": {
        const params = (msg.params ?? {}) as { name?: string; arguments?: Record<string, unknown> };
        const toolName = String(params.name ?? "");
        const toolArgs = (params.arguments ?? {}) as Record<string, unknown>;
        if (!toolName) {
          return {
            response: {
              jsonrpc: "2.0",
              id,
              error: { code: -32602, message: "tools/call requires params.name" },
            },
            sessionId,
          };
        }
        try {
          const result = await dispatchToolCall(this.lifecycle, toolName, toolArgs, sessionId);
          return {
            response: { jsonrpc: "2.0", id, result: toMcpToolResponse(result) },
            sessionId,
          };
        } catch (err) {
          return {
            response: {
              jsonrpc: "2.0",
              id,
              result: toMcpToolResponse({
                text: `ERROR: ${err instanceof Error ? err.message : String(err)}`,
                isError: true,
              }),
            },
            sessionId,
          };
        }
      }

      default:
        if (isNotification) return { response: null, sessionId };
        return {
          response: {
            jsonrpc: "2.0",
            id,
            error: { code: -32601, message: `Method not found: ${msg.method}` },
          },
          sessionId,
        };
    }
  }
}

export interface RunningHttpServer {
  host: string;
  port: number;
  url: string;
  stop: () => Promise<void>;
}

const MAX_BODY_BYTES = 8 * 1024 * 1024;

export async function startHttpDaemonServer(
  lifecycle: BrowserLifecycle
): Promise<RunningHttpServer> {
  const { host, port, allowRemote } = lifecycle.config;
  // Fail-closed: always enforce a strong non-empty Bearer token
  const token = lifecycle.config.token || randomBytes(32).toString("hex");
  lifecycle.config.token = token;
  const router = new McpJsonRpcRouter(lifecycle);

  async function handleWebRequest(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const pathname = url.pathname;

    // Anti-DNS-rebinding Origin check
    if (!isOriginAllowed(req.headers.get("origin"), allowRemote)) {
      return new Response(JSON.stringify({ error: "Forbidden origin" }), {
        status: 403,
        headers: { "content-type": "application/json" },
      });
    }

    // Minimal unauthenticated health probe (leaks zero secrets/URLs/tabs)
    if (pathname === "/health" && req.method === "GET") {
      return new Response(
        JSON.stringify({
          ok: true,
          service: "helium-pilot",
          version: PACKAGE_VERSION,
          running: lifecycle.isRunning,
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }

    // Constant-time Bearer auth for every operational endpoint
    if (!verifyBearerToken(req.headers.get("authorization"), token)) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { "content-type": "application/json", "www-authenticate": 'Bearer realm="helium-pilot"' },
      });
    }

    // Direct CLI tool endpoint (/api/tool)
    if (pathname === "/api/tool" && req.method === "POST") {
      try {
        const body = (await req.json()) as {
          name?: string;
          arguments?: Record<string, unknown>;
          sessionId?: string;
        };
        if (!body.name) {
          return new Response(JSON.stringify({ error: "Missing tool name" }), {
            status: 400,
            headers: { "content-type": "application/json" },
          });
        }
        const res = await dispatchToolCall(
          lifecycle,
          body.name,
          body.arguments ?? {},
          body.sessionId
        );
        return new Response(JSON.stringify(res), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      } catch (err) {
        return new Response(
          JSON.stringify({
            text: `ERROR: ${err instanceof Error ? err.message : String(err)}`,
            isError: true,
          }),
          { status: 400, headers: { "content-type": "application/json" } }
        );
      }
    }

    // Streamable HTTP MCP endpoint (/mcp)
    if (pathname === "/mcp") {
      if (req.method === "DELETE") {
        const sid = req.headers.get("mcp-session-id");
        if (sid) await router.deleteSession(sid);
        return new Response(null, { status: 204 });
      }

      if (req.method === "GET") {
        return new Response(JSON.stringify({ error: "Use POST /mcp for Streamable HTTP JSON-RPC" }), {
          status: 405,
          headers: { "content-type": "application/json", allow: "POST, DELETE" },
        });
      }

      if (req.method !== "POST") {
        return new Response("Method Not Allowed", { status: 405, headers: { allow: "POST, DELETE" } });
      }

      const rawText = await req.text();
      if (Buffer.byteLength(rawText, "utf8") > MAX_BODY_BYTES) {
        return new Response(JSON.stringify({ error: "Payload too large" }), {
          status: 413,
          headers: { "content-type": "application/json" },
        });
      }

      let parsed: JsonRpcRequest | JsonRpcRequest[];
      try {
        parsed = JSON.parse(rawText);
      } catch {
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: null,
            error: { code: -32700, message: "Parse error" },
          }),
          { status: 400, headers: { "content-type": "application/json" } }
        );
      }

      const incomingSid = req.headers.get("mcp-session-id") ?? undefined;

      if (Array.isArray(parsed)) {
        const responses: JsonRpcResponse[] = [];
        let outSid = incomingSid;
        for (const item of parsed) {
          const r = await router.handleRpcMessage(item, outSid);
          if (r.sessionId) outSid = r.sessionId;
          if (r.response) responses.push(r.response);
        }
        if (responses.length === 0) {
          return new Response(null, { status: 202 });
        }
        const headers: Record<string, string> = { "content-type": "application/json" };
        if (outSid) headers["mcp-session-id"] = outSid;
        return new Response(JSON.stringify(responses), { status: 200, headers });
      }

      const r = await router.handleRpcMessage(parsed, incomingSid);
      if (!r.response) {
        const headers: Record<string, string> = {};
        if (r.sessionId) headers["mcp-session-id"] = r.sessionId;
        return new Response(null, { status: 202, headers });
      }
      const headers: Record<string, string> = { "content-type": "application/json" };
      if (r.sessionId) headers["mcp-session-id"] = r.sessionId;
      return new Response(JSON.stringify(r.response), { status: 200, headers });
    }

    return new Response(JSON.stringify({ error: "Not Found" }), {
      status: 404,
      headers: { "content-type": "application/json" },
    });
  }

  // Native Bun.serve when running under Bun (ultra-low ~12-15MB PSS!)
  if (typeof Bun !== "undefined" && typeof Bun.serve === "function") {
    const server = Bun.serve({
      hostname: host,
      port,
      idleTimeout: 120,
      fetch: handleWebRequest,
    });
    const boundPort = server.port ?? port;
    return {
      host,
      port: boundPort,
      url: `http://${host}:${boundPort}`,
      stop: async () => {
        server.stop(true);
      },
    };
  }

  // Pure Node.js 22+ fallback
  const nodeSrv = createNodeHttpServer(async (req: IncomingMessage, res: ServerResponse) => {
    try {
      const chunks: Buffer[] = [];
      let total = 0;
      for await (const chunk of req) {
        const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        total += b.length;
        if (total > MAX_BODY_BYTES) {
          res.writeHead(413, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: "Payload too large" }));
          return;
        }
        chunks.push(b);
      }
      const fullUrl = `http://${req.headers.host || `${host}:${port}`}${req.url || "/"}`;
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) {
        if (Array.isArray(v)) headers.set(k, v.join(", "));
        else if (v !== undefined) headers.set(k, v);
      }
      const webReq = new Request(fullUrl, {
        method: req.method,
        headers,
        body: req.method === "GET" || req.method === "HEAD" ? undefined : Buffer.concat(chunks),
      });
      const webResp = await handleWebRequest(webReq);
      const respHeaders: Record<string, string> = {};
      webResp.headers.forEach((v, k) => {
        respHeaders[k] = v;
      });
      res.writeHead(webResp.status, respHeaders);
      const buf = Buffer.from(await webResp.arrayBuffer());
      res.end(buf);
    } catch {
      res.writeHead(500);
      res.end("Internal Server Error");
    }
  });

  await new Promise<void>((resolve, reject) => {
    nodeSrv.once("error", reject);
    nodeSrv.listen(port, host, () => resolve());
  });
  const addr = nodeSrv.address();
  const boundPort = typeof addr === "object" && addr ? addr.port : port;

  return {
    host,
    port: boundPort,
    url: `http://${host}:${boundPort}`,
    stop: () =>
      new Promise<void>((resolve) => {
        nodeSrv.close(() => resolve());
      }),
  };
}
