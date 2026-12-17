import type { BrowserLifecycle } from "../browser/lifecycle.ts";
export declare const PACKAGE_VERSION = "0.1.0";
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
    error?: {
        code: number;
        message: string;
        data?: unknown;
    };
}
/**
 * Constant-time raw token comparison (hashes both sides to 32-byte SHA-256
 * before timingSafeEqual so token length cannot leak via timing).
 * Fail-closed: empty expectedToken or presented always rejects.
 */
export declare function verifyTokenValue(presented: string | null | undefined, expectedToken: string): boolean;
/**
 * Constant-time Bearer token verification (hashes both sides to 32-byte SHA-256
 * before timingSafeEqual so token length cannot leak via timing).
 * Fail-closed: empty expectedToken always rejects.
 */
export declare function verifyBearerToken(authHeader: string | null | undefined, expectedToken: string): boolean;
/**
 * Anti-DNS-rebinding Origin validation per MCP Streamable HTTP specification.
 * Requests without an Origin header (non-browser MCP clients / CLI) pass;
 * browser-originated requests MUST come from localhost / 127.0.0.1 / ::1.
 */
export declare function isOriginAllowed(origin: string | null | undefined, allowRemote?: boolean): boolean;
export declare class McpJsonRpcRouter {
    private readonly lifecycle;
    private readonly sessions;
    private static readonly MAX_SESSIONS;
    private static readonly SESSION_TTL_MS;
    constructor(lifecycle: BrowserLifecycle);
    get activeSessionCount(): number;
    hasSession(sessionId: string): boolean;
    private evictStaleSessions;
    deleteSession(sessionId: string): Promise<void>;
    handleRpcMessage(msg: JsonRpcRequest, incomingSessionId?: string): Promise<{
        response: JsonRpcResponse | null;
        sessionId?: string;
    }>;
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
export declare function startHttpDaemonServer(lifecycle: BrowserLifecycle, opts?: HttpDaemonOptions): Promise<RunningHttpServer>;
