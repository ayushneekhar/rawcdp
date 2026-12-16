import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BrowserLifecycle } from "../src/browser/lifecycle.ts";
import { resolveConfig } from "../src/config.ts";
import {
  isOriginAllowed,
  startHttpDaemonServer,
  verifyBearerToken,
  type RunningHttpServer,
} from "../src/mcp/http-server.ts";

const tmpDir = mkdtempSync(join(tmpdir(), "hp-mcp-test-"));
const TOKEN = "test-secret-token-1234567890abcdef";
let server: RunningHttpServer;
let lifecycle: BrowserLifecycle;

afterAll(async () => {
  await server?.stop();
  await lifecycle?.shutdown();
  rmSync(tmpDir, { recursive: true, force: true });
});

describe("Streamable HTTP MCP Security, Auth & Routing", () => {
  test("verifyBearerToken is fail-closed and constant-time", () => {
    expect(verifyBearerToken(`Bearer ${TOKEN}`, TOKEN)).toBe(true);
    expect(verifyBearerToken(`bearer ${TOKEN}`, TOKEN)).toBe(true);
    expect(verifyBearerToken(`Bearer wrong`, TOKEN)).toBe(false);
    expect(verifyBearerToken(`Bearer ${TOKEN}x`, TOKEN)).toBe(false);
    expect(verifyBearerToken(null, TOKEN)).toBe(false);
    expect(verifyBearerToken(`Bearer anything`, "")).toBe(false);
  });

  test("isOriginAllowed blocks cross-origin DNS rebinding attacks", () => {
    expect(isOriginAllowed(null)).toBe(true);
    expect(isOriginAllowed("http://127.0.0.1:9223")).toBe(true);
    expect(isOriginAllowed("http://localhost:3000")).toBe(true);
    expect(isOriginAllowed("https://evil.example.com")).toBe(false);
    expect(isOriginAllowed("http://192.168.1.50:8080")).toBe(false);
    expect(isOriginAllowed("not-a-url")).toBe(false);
  });

  test("Streamable HTTP MCP enforces Bearer auth, Origin check, Mcp-Session-Id, and 5 lean tools", async () => {
    const cfg = resolveConfig(
      {
        host: "127.0.0.1",
        port: 0, // ephemeral port
        token: TOKEN,
        userDataDir: join(tmpDir, "profile"),
        downloadDir: join(tmpDir, "dl"),
        idleTimeoutSec: 0,
      },
      false
    );
    lifecycle = new BrowserLifecycle(cfg);
    server = await startHttpDaemonServer(lifecycle);

    // 1. Health endpoint works without auth
    const health = await fetch(`${server.url}/health`);
    expect(health.status).toBe(200);
    const healthJson = (await health.json()) as { ok: boolean; service: string };
    expect(healthJson.ok).toBe(true);
    expect(healthJson.service).toBe("helium-pilot");

    // 2. /mcp rejects missing or wrong Bearer token
    const noAuth = await fetch(`${server.url}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
    });
    expect(noAuth.status).toBe(401);

    // 3. /mcp rejects evil Origin even with valid Bearer token
    const evilOrigin = await fetch(`${server.url}/mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${TOKEN}`,
        origin: "https://attacker.example",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
    });
    expect(evilOrigin.status).toBe(403);

    // 4. Initialize issues Mcp-Session-Id
    const initResp = await fetch(`${server.url}/mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${TOKEN}`,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "test", version: "1.0" } },
      }),
    });
    expect(initResp.status).toBe(200);
    const sid = initResp.headers.get("mcp-session-id");
    expect(sid).toBeTruthy();

    // 5. notifications/initialized returns 202
    const notif = await fetch(`${server.url}/mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${TOKEN}`,
        "mcp-session-id": sid!,
      },
      body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
    });
    expect(notif.status).toBe(202);

    // 6. tools/list returns exact 5 core tools
    const listResp = await fetch(`${server.url}/mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${TOKEN}`,
        "mcp-session-id": sid!,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
    });
    expect(listResp.status).toBe(200);
    const listJson = (await listResp.json()) as { result: { tools: Array<{ name: string }> } };
    expect(listJson.result.tools.map((t) => t.name)).toEqual([
      "browser_act",
      "browser_inspect",
      "browser_net",
      "browser_tabs",
      "browser_session",
    ]);

    // 7. tools/call browser_session(status) succeeds while browser stays asleep (0 MB browser RAM!)
    const callResp = await fetch(`${server.url}/mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${TOKEN}`,
        "mcp-session-id": sid!,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "browser_session", arguments: { action: "status" } },
      }),
    });
    expect(callResp.status).toBe(200);
    const callJson = (await callResp.json()) as { result: { content: Array<{ text: string }> } };
    const statusObj = JSON.parse(callJson.result.content[0]!.text);
    expect(statusObj.running).toBe(false);
    expect(statusObj.activeTabs).toBe(0);

    // 8. DELETE /mcp cleans up session
    const delResp = await fetch(`${server.url}/mcp`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${TOKEN}`, "mcp-session-id": sid! },
    });
    expect(delResp.status).toBe(204);
  });
});
