import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { createServer as createNodeHttpServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { BrowserLifecycle } from "../browser/lifecycle.ts";
import { isLoopbackHost } from "../config.ts";
import { HandoffError } from "../page/handoff.ts";
import { renderHandoffViewerHtml } from "../page/handoff-viewer.ts";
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
 * Constant-time raw token comparison (hashes both sides to 32-byte SHA-256
 * before timingSafeEqual so token length cannot leak via timing).
 * Fail-closed: empty expectedToken or presented always rejects.
 */
export function verifyTokenValue(presented: string | null | undefined, expectedToken: string): boolean {
  if (!expectedToken || expectedToken.length === 0) return false;
  if (!presented) return false;
  const trimmed = presented.trim();
  if (!trimmed) return false;
  const a = createHash("sha256").update(trimmed).digest();
  const b = createHash("sha256").update(expectedToken).digest();
  return timingSafeEqual(a, b);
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
  return verifyTokenValue(match[1], expectedToken);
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
              serverInfo: { name: "rawcdp", version: PACKAGE_VERSION },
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

export interface HttpDaemonOptions {
  ssePingIntervalMs?: number;
}

const MAX_BODY_BYTES = 8 * 1024 * 1024;
const HANDOFF_ROUTE_RE = /^\/handoff\/([^/]+)(?:\/(stream|input|complete|view))?$/;

function jsonResp(body: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...extraHeaders },
  });
}

export async function startHttpDaemonServer(
  lifecycle: BrowserLifecycle,
  opts: HttpDaemonOptions = {}
): Promise<RunningHttpServer> {
  const { host, port, allowRemote } = lifecycle.config;
  const ssePingIntervalMs = opts.ssePingIntervalMs ?? 15_000;
  // Fail-closed: always enforce a strong non-empty Bearer token
  const token = lifecycle.config.token || randomBytes(32).toString("hex");
  lifecycle.config.token = token;
  const router = new McpJsonRpcRouter(lifecycle);

  async function handleWebRequest(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const pathname = url.pathname;

    // Anti-DNS-rebinding Origin check
    if (!isOriginAllowed(req.headers.get("origin"), allowRemote)) {
      return jsonResp({ error: "Forbidden origin" }, 403);
    }

    // Minimal unauthenticated health probe (leaks zero secrets/URLs/tabs)
    if (pathname === "/health" && req.method === "GET") {
      return jsonResp({
        ok: true,
        service: "rawcdp",
        version: PACKAGE_VERSION,
        running: lifecycle.isRunning,
      });
    }

    // Match handoff subroutes so GET /handoff/:id/view can also accept ?token=...
    const handoffMatch = HANDOFF_ROUTE_RE.exec(pathname);
    const isHandoffViewerGet =
      Boolean(handoffMatch && handoffMatch[2] === "view" && req.method === "GET");

    // Constant-time Bearer auth for every operational endpoint
    // (GET /handoff/:id/view additionally accepts ?token=... for standalone browser access)
    const bearerOk = verifyBearerToken(req.headers.get("authorization"), token);
    const queryTokenOk =
      isHandoffViewerGet && verifyTokenValue(url.searchParams.get("token"), token);

    if (!bearerOk && !queryTokenOk) {
      return jsonResp({ error: "Unauthorized" }, 401, {
        "www-authenticate": 'Bearer realm="rawcdp"',
      });
    }

    // Remote Browser Handoff collection routes: GET /handoff, POST /handoff
    if (pathname === "/handoff") {
      if (req.method === "GET") {
        const includeAll = url.searchParams.get("all") === "1" || url.searchParams.get("all") === "true";
        return jsonResp({ sessions: lifecycle.handoff.list(includeAll) }, 200);
      }

      if (req.method === "POST") {
        const rawText = await req.text();
        if (Buffer.byteLength(rawText, "utf8") > MAX_BODY_BYTES) {
          return jsonResp({ error: "Payload too large" }, 413);
        }
        let body: Record<string, unknown> = {};
        if (rawText.trim().length > 0) {
          try {
            const parsed = JSON.parse(rawText);
            if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
              return jsonResp({ error: "Request body must be a JSON object" }, 400);
            }
            body = parsed as Record<string, unknown>;
          } catch {
            return jsonResp({ error: "Invalid JSON body" }, 400);
          }
        }
        try {
          const summary = await lifecycle.handoff.start({
            tabId: typeof body.tab_id === "string" ? body.tab_id : undefined,
            reason: typeof body.reason === "string" ? body.reason : undefined,
            timeoutSec: typeof body.timeout_sec === "number" ? body.timeout_sec : undefined,
            quality: typeof body.quality === "number" ? body.quality : undefined,
            maxWidth: typeof body.max_width === "number" ? body.max_width : undefined,
          });
          return jsonResp(summary, 201);
        } catch (err) {
          if (err instanceof HandoffError) {
            return jsonResp({ error: err.message }, err.statusCode);
          }
          return jsonResp(
            { error: err instanceof Error ? err.message : String(err) },
            500
          );
        }
      }

      return new Response("Method Not Allowed", {
        status: 405,
        headers: { allow: "GET, POST" },
      });
    }

    // Remote Browser Handoff item routes:
    //   GET  /handoff/:id
    //   GET  /handoff/:id/stream
    //   POST /handoff/:id/input
    //   POST /handoff/:id/complete
    //   GET  /handoff/:id/view
    if (handoffMatch) {
      let id: string;
      try {
        id = decodeURIComponent(handoffMatch[1]!);
      } catch {
        return jsonResp({ error: "Invalid handoff session id" }, 400);
      }
      const sub = handoffMatch[2];

      if (!sub) {
        if (req.method !== "GET") {
          return new Response("Method Not Allowed", { status: 405, headers: { allow: "GET" } });
        }
        const summary = lifecycle.handoff.get(id);
        if (!summary) return jsonResp({ error: "Handoff session not found" }, 404);
        return jsonResp(summary, 200);
      }

      if (sub === "view") {
        if (req.method !== "GET") {
          return new Response("Method Not Allowed", { status: 405, headers: { allow: "GET" } });
        }
        const summary = lifecycle.handoff.get(id);
        if (!summary) return jsonResp({ error: "Handoff session not found" }, 404);
        return new Response(renderHandoffViewerHtml(summary), {
          status: 200,
          headers: {
            "content-type": "text/html; charset=utf-8",
            "cache-control": "no-store",
            "referrer-policy": "no-referrer",
            "content-security-policy":
              "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; connect-src 'self'",
          },
        });
      }

      if (sub === "stream") {
        if (req.method !== "GET") {
          return new Response("Method Not Allowed", { status: 405, headers: { allow: "GET" } });
        }
        const existing = lifecycle.handoff.get(id);
        if (!existing) return jsonResp({ error: "Handoff session not found" }, 404);

        const encoder = new TextEncoder();
        let closed = false;
        let unsubscribe: (() => void) | undefined;
        let pingTimer: ReturnType<typeof setInterval> | undefined;
        let onAbort: (() => void) | undefined;

        const cleanup = () => {
          if (closed) return;
          closed = true;
          if (pingTimer) {
            clearInterval(pingTimer);
            pingTimer = undefined;
          }
          if (unsubscribe) {
            unsubscribe();
            unsubscribe = undefined;
          }
          if (onAbort && req.signal) {
            req.signal.removeEventListener("abort", onAbort);
            onAbort = undefined;
          }
        };

        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            const safeEnqueue = (chunk: string): boolean => {
              if (closed) return false;
              try {
                controller.enqueue(encoder.encode(chunk));
                return true;
              } catch {
                cleanup();
                return false;
              }
            };

            onAbort = () => {
              cleanup();
              try {
                controller.close();
              } catch {
                // ignore
              }
            };
            if (req.signal) {
              if (req.signal.aborted) {
                onAbort();
                return;
              }
              req.signal.addEventListener("abort", onAbort, { once: true });
            }

            try {
              unsubscribe = lifecycle.handoff.subscribe(id, {
                onState: (summary) => {
                  safeEnqueue(`event: state\ndata: ${JSON.stringify(summary)}\n\n`);
                },
                onFrame: (frame) => {
                  safeEnqueue(`event: frame\ndata: ${JSON.stringify(frame)}\n\n`);
                },
                onClose: () => {
                  cleanup();
                  try {
                    controller.close();
                  } catch {
                    // ignore
                  }
                },
              });
            } catch {
              cleanup();
              try {
                controller.close();
              } catch {
                // ignore
              }
              return;
            }

            if (!closed && ssePingIntervalMs > 0) {
              pingTimer = setInterval(() => {
                if (!safeEnqueue(": ping\n\n")) {
                  try {
                    controller.close();
                  } catch {
                    // ignore
                  }
                }
              }, ssePingIntervalMs);
              pingTimer.unref();
            }
          },
          cancel() {
            cleanup();
          },
        });

        return new Response(stream, {
          status: 200,
          headers: {
            "content-type": "text/event-stream",
            "cache-control": "no-cache, no-transform",
            "x-accel-buffering": "no",
            connection: "keep-alive",
          },
        });
      }

      if (sub === "input") {
        if (req.method !== "POST") {
          return new Response("Method Not Allowed", { status: 405, headers: { allow: "POST" } });
        }
        // Privacy invariant: NEVER log or echo input payloads (passwords, OTPs, PINs)!
        const rawText = await req.text();
        if (Buffer.byteLength(rawText, "utf8") > MAX_BODY_BYTES) {
          return jsonResp({ error: "Payload too large" }, 413);
        }
        let body: Record<string, unknown>;
        try {
          const parsed = JSON.parse(rawText);
          if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
            return jsonResp({ error: "Request body must be a JSON object" }, 400);
          }
          body = parsed as Record<string, unknown>;
        } catch {
          return jsonResp({ error: "Invalid JSON body" }, 400);
        }

        const events: unknown[] = [];
        if (body.event !== undefined) events.push(body.event);
        if (body.events !== undefined) {
          if (!Array.isArray(body.events)) {
            return jsonResp({ error: "events must be an array" }, 400);
          }
          events.push(...body.events);
        }
        if (events.length === 0) {
          return jsonResp({ error: "Missing event or events" }, 400);
        }

        try {
          await lifecycle.handoff.dispatchInput(id, events);
          return jsonResp({ ok: true }, 200);
        } catch (err) {
          if (err instanceof HandoffError) {
            return jsonResp({ error: err.message }, err.statusCode);
          }
          return jsonResp({ error: "Input dispatch failed" }, 500);
        }
      }

      if (sub === "complete") {
        if (req.method !== "POST") {
          return new Response("Method Not Allowed", { status: 405, headers: { allow: "POST" } });
        }
        const rawText = await req.text();
        if (Buffer.byteLength(rawText, "utf8") > MAX_BODY_BYTES) {
          return jsonResp({ error: "Payload too large" }, 413);
        }
        let body: Record<string, unknown> = {};
        if (rawText.trim().length > 0) {
          try {
            const parsed = JSON.parse(rawText);
            if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
              return jsonResp({ error: "Request body must be a JSON object" }, 400);
            }
            body = parsed as Record<string, unknown>;
          } catch {
            return jsonResp({ error: "Invalid JSON body" }, 400);
          }
        }
        const statusRaw = body.status === undefined ? "done" : body.status;
        if (statusRaw !== "done" && statusRaw !== "cancelled") {
          return jsonResp({ error: 'status must be "done" or "cancelled"' }, 400);
        }
        const note = typeof body.note === "string" ? body.note : undefined;
        try {
          const summary = await lifecycle.handoff.complete(id, statusRaw, note);
          return jsonResp(summary, 200);
        } catch (err) {
          if (err instanceof HandoffError) {
            return jsonResp({ error: err.message }, err.statusCode);
          }
          return jsonResp(
            { error: err instanceof Error ? err.message : String(err) },
            500
          );
        }
      }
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
      idleTimeout: 255, // Supports up to 180s blocking MCP handoff waits + SSE streams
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

  // Pure Node.js 22+ fallback (with zero-buffer SSE streaming + disconnect cleanup)
  const nodeSrv = createNodeHttpServer(async (req: IncomingMessage, res: ServerResponse) => {
    const ac = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) ac.abort();
    };
    req.on("close", onClose);
    res.on("close", onClose);

    try {
      const chunks: Buffer[] = [];
      let total = 0;
      if (req.method !== "GET" && req.method !== "HEAD") {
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
        signal: ac.signal,
      });
      const webResp = await handleWebRequest(webReq);
      const respHeaders: Record<string, string> = {};
      webResp.headers.forEach((v, k) => {
        respHeaders[k] = v;
      });
      res.writeHead(webResp.status, respHeaders);
      const isStream =
        Boolean(webResp.body) &&
        (respHeaders["content-type"]?.includes("text/event-stream") ?? false);
      if (isStream && webResp.body) {
        res.flushHeaders();
        const reader = webResp.body.getReader();
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (res.destroyed || res.writableEnded) {
              await reader.cancel().catch(() => {});
              break;
            }
            res.write(value);
          }
        } catch {
          // Client disconnected
        } finally {
          reader.releaseLock();
          if (!res.writableEnded) res.end();
        }
      } else if (webResp.body) {
        const buf = Buffer.from(await webResp.arrayBuffer());
        if (!res.writableEnded) res.end(buf);
      } else {
        if (!res.writableEnded) res.end();
      }
    } catch {
      if (!res.headersSent) {
        res.writeHead(500);
        res.end("Internal Server Error");
      } else if (!res.writableEnded) {
        res.end();
      }
    } finally {
      req.off("close", onClose);
      res.off("close", onClose);
    }
  });
  nodeSrv.requestTimeout = 0;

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
