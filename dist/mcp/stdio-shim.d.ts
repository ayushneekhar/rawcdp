import { type PilotConfig } from "../config.ts";
export declare function isDaemonReachable(host: string, port: number, timeoutMs?: number): Promise<boolean>;
export declare function ensureLocalDaemon(config: PilotConfig): Promise<boolean>;
/**
 * Zero-config stdio MCP entrypoint.
 * - If a shared local `rawcdp` daemon is running (or auto-spawned via `--auto-daemon`),
 *   transparently forwards JSON-RPC over HTTP to `/mcp` so N stdio clients share ONE warm daemon.
 * - Otherwise runs an embedded in-process MCP server directly over stdio.
 */
export declare function runStdioMcp(config: PilotConfig, opts?: {
    standalone?: boolean;
}): Promise<void>;
