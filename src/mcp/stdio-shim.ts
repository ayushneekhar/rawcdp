import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { BrowserLifecycle } from "../browser/lifecycle.ts";
import { readExistingToken, type PilotConfig } from "../config.ts";
import { McpJsonRpcRouter, type JsonRpcRequest } from "./http-server.ts";

export async function isDaemonReachable(
  host: string,
  port: number,
  timeoutMs = 200
): Promise<boolean> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetch(`http://${host}:${port}/health`, { signal: ac.signal });
    if (!res.ok) return false;
    const data = (await res.json()) as { ok?: boolean; service?: string };
    return data.ok === true && (data.service === "rawcdp" || data.service === "helium-pilot");
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export async function ensureLocalDaemon(config: PilotConfig): Promise<boolean> {
  if (await isDaemonReachable(config.host, config.port, 180)) {
    return true;
  }
  if (!config.autoDaemon) return false;

  const entryScript = process.argv[1];
  if (!entryScript) return false;

  const daemonArgs = [
    entryScript,
    "daemon",
    "--host",
    config.host,
    "--port",
    String(config.port),
    "--mode",
    config.mode,
    "--transport",
    config.transport,
    "--idle-timeout",
    String(config.idleTimeoutSec),
    "--max-tabs",
    String(config.maxTabs),
    "--user-data-dir",
    config.userDataDir,
    "--browser",
    config.browser,
    "--download-dir",
    config.downloadDir,
    "--token-file",
    config.tokenFile,
  ];
  if (config.cdpUrl) daemonArgs.push("--cdp-url", config.cdpUrl);
  if (config.enableFetchTool) daemonArgs.push("--enable-fetch");
  if (config.disableHeliumNoise) daemonArgs.push("--disable-helium-noise");

  try {
    const child = spawn(process.execPath, daemonArgs, {
      detached: true,
      stdio: "ignore",
      env: process.env,
    });
    child.unref();
  } catch {
    return false;
  }

  const deadline = Date.now() + 4000;
  while (Date.now() < deadline) {
    if (await isDaemonReachable(config.host, config.port, 150)) {
      return true;
    }
    await new Promise((r) => setTimeout(r, 60));
  }
  return false;
}

/**
 * Zero-config stdio MCP entrypoint.
 * - If a shared local `rawcdp` daemon is running (or auto-spawned via `--auto-daemon`),
 *   transparently forwards JSON-RPC over HTTP to `/mcp` so N stdio clients share ONE warm daemon.
 * - Otherwise runs an embedded in-process MCP server directly over stdio.
 */
export async function runStdioMcp(
  config: PilotConfig,
  opts: { standalone?: boolean } = {}
): Promise<void> {
  const useDaemon = !opts.standalone && (await ensureLocalDaemon(config));

  if (useDaemon) {
    await runForwardingStdioShim(config);
    return;
  }

  await runEmbeddedStdioServer(config);
}

async function runForwardingStdioShim(config: PilotConfig): Promise<void> {
  const mcpUrl = `http://${config.host}:${config.port}/mcp`;
  let token = readExistingToken(config.tokenFile, config.token) ?? "";
  let mcpSessionId: string | undefined;
  let initPromise: Promise<void> | null = null;

  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });

  const forwardLine = async (line: string): Promise<void> => {
    const trimmed = line.trim();
    if (!trimmed) return;

    let msg: JsonRpcRequest | JsonRpcRequest[];
    try {
      msg = JSON.parse(trimmed);
    } catch {
      process.stdout.write(
        `${JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } })}\n`
      );
      return;
    }

    const isInit = !Array.isArray(msg) && msg.method === "initialize";
    if (!isInit && initPromise) {
      await initPromise;
    }

    const doSend = async (): Promise<void> => {
      if (!token) {
        token = readExistingToken(config.tokenFile, config.token) ?? "";
      }
      const headers: Record<string, string> = {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      };
      if (token) headers.authorization = `Bearer ${token}`;
      if (mcpSessionId) headers["mcp-session-id"] = mcpSessionId;

      try {
        const resp = await fetch(mcpUrl, {
          method: "POST",
          headers,
          body: trimmed,
        });
        const newSid = resp.headers.get("mcp-session-id");
        if (newSid) mcpSessionId = newSid;

        if (resp.status === 202 || resp.status === 204) return;
        const body = await resp.text();
        if (body.trim()) {
          process.stdout.write(`${body.trim()}\n`);
        }
      } catch (err) {
        if (!Array.isArray(msg) && msg.id !== undefined) {
          process.stdout.write(
            `${JSON.stringify({
              jsonrpc: "2.0",
              id: msg.id,
              error: {
                code: -32001,
                message: `Failed to forward to local rawcdp daemon at ${mcpUrl}: ${
                  err instanceof Error ? err.message : String(err)
                }`,
              },
            })}\n`
          );
        }
      }
    };

    if (isInit) {
      initPromise = doSend();
      await initPromise;
      initPromise = null;
    } else {
      await doSend();
    }
  };

  const inFlight = new Set<Promise<void>>();
  rl.on("line", (line) => {
    const task = forwardLine(line)
      .catch(() => {})
      .finally(() => inFlight.delete(task));
    inFlight.add(task);
  });

  const cleanup = async () => {
    await Promise.allSettled([...inFlight]);
    if (mcpSessionId) {
      const headers: Record<string, string> = { "mcp-session-id": mcpSessionId };
      if (token) headers.authorization = `Bearer ${token}`;
      await fetch(mcpUrl, { method: "DELETE", headers }).catch(() => {});
      mcpSessionId = undefined;
    }
  };

  await new Promise<void>((resolve) => {
    rl.once("close", resolve);
    process.once("SIGINT", resolve);
    process.once("SIGTERM", resolve);
  });
  await cleanup();
}

async function runEmbeddedStdioServer(config: PilotConfig): Promise<void> {
  const lifecycle = new BrowserLifecycle(config);
  const router = new McpJsonRpcRouter(lifecycle);
  let sessionId: string | undefined;

  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  let chain: Promise<void> = Promise.resolve();

  const processLine = async (line: string): Promise<void> => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let parsed: JsonRpcRequest | JsonRpcRequest[];
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      process.stdout.write(
        `${JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } })}\n`
      );
      return;
    }

    if (Array.isArray(parsed)) {
      const responses = [];
      for (const item of parsed) {
        const r = await router.handleRpcMessage(item, sessionId);
        if (r.sessionId) sessionId = r.sessionId;
        if (r.response) responses.push(r.response);
      }
      if (responses.length > 0) {
        process.stdout.write(`${JSON.stringify(responses)}\n`);
      }
      return;
    }

    const r = await router.handleRpcMessage(parsed, sessionId);
    if (r.sessionId) sessionId = r.sessionId;
    if (r.response) {
      process.stdout.write(`${JSON.stringify(r.response)}\n`);
    }
  };

  rl.on("line", (line) => {
    chain = chain.then(() => processLine(line)).catch(() => {});
  });

  await new Promise<void>((resolve) => {
    rl.once("close", resolve);
    process.once("SIGINT", resolve);
    process.once("SIGTERM", resolve);
  });

  await chain.catch(() => {});
  await lifecycle.shutdown();
}
