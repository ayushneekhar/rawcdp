import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BrowserLifecycle } from "../src/browser/lifecycle.ts";
import { CdpClient } from "../src/cdp/client.ts";
import { MockTransport } from "../src/cdp/transport.ts";
import { runCli } from "../src/cli/cli.ts";
import { resolveConfig } from "../src/config.ts";
import { startHttpDaemonServer, type RunningHttpServer } from "../src/mcp/http-server.ts";
import { dispatchToolCall, getMcpTools } from "../src/mcp/tools.ts";
import {
  HandoffError,
  extractDomain,
  hasMaterialUrlChange,
  parseJpegDimensions,
  type CaptchaRect,
  type HandoffSessionSummary,
  type HandoffWebhookPayload,
} from "../src/page/handoff.ts";

const tmpDir = mkdtempSync(join(tmpdir(), "rawcdp-handoff-test-"));
const TOKEN = "handoff-test-bearer-token-abcdef0123456789";

// Minimal valid JPEG header containing SOI + SOF0 (width=640, height=400) + EOI
const SAMPLE_JPEG_640x400_B64 = Buffer.from([
  0xff, 0xd8, // SOI
  0xff, 0xc0, // SOF0
  0x00, 0x11, // length = 17
  0x08, // 8-bit precision
  0x01, 0x90, // height = 400 (0x0190)
  0x02, 0x80, // width  = 640 (0x0280)
  0x03, // 3 components
  0x01, 0x11, 0x00,
  0x02, 0x11, 0x00,
  0x03, 0x11, 0x00,
  0xff, 0xd9, // EOI
]).toString("base64");

interface MockPageState {
  url: string;
  title: string;
  viewport: { width: number; height: number };
  captchaRect: CaptchaRect | null;
  history: Array<{ id: number; url: string }>;
  historyIndex: number;
}

interface MockBrowserHarness {
  transport: MockTransport;
  client: CdpClient;
  lifecycle: BrowserLifecycle;
  pages: Map<string, MockPageState>;
  sessionToTarget: Map<string, string>;
  targetToSession: Map<string, string>;
}

async function createMockHarness(
  opts: {
    idleTimeoutSec?: number;
    hookUrl?: string;
    hookTokenFile?: string;
    hookHeader?: string;
    pollIntervalMs?: number;
    initialFrameFallbackMs?: number;
    webhookTimeoutMs?: number;
    fetchImpl?: typeof fetch;
    initialTabs?: Array<{ targetId: string; url: string; title: string; captchaRect?: CaptchaRect | null }>;
  } = {}
): Promise<MockBrowserHarness> {
  const pages = new Map<string, MockPageState>();
  const sessionToTarget = new Map<string, string>();
  const targetToSession = new Map<string, string>();
  let nextSessNum = 1;
  let nextTargetNum = 1;

  const initialTabs = opts.initialTabs ?? [
    {
      targetId: "T1",
      url: "https://hsbc.mandatehq.com/login",
      title: "Sign In",
      captchaRect: { x: 400, y: 320, width: 304, height: 78 },
    },
  ];
  for (const t of initialTabs) {
    pages.set(t.targetId, {
      url: t.url,
      title: t.title,
      viewport: { width: 1280, height: 800 },
      captchaRect: t.captchaRect ?? null,
      history: [
        { id: 1, url: "https://hsbc.mandatehq.com/" },
        { id: 2, url: t.url },
        { id: 3, url: "https://hsbc.mandatehq.com/next" },
      ],
      historyIndex: 1,
    });
  }

  const transport = new MockTransport((frame) => {
    const tid = frame.sessionId ? sessionToTarget.get(frame.sessionId) : undefined;
    const page = tid ? pages.get(tid) : undefined;

    switch (frame.method) {
      case "Browser.getVersion":
        return { product: "Chrome/134.0.0.0", userAgent: "Mozilla/5.0 Chrome/134.0.0.0" };

      case "Target.getTargets":
        return {
          targetInfos: [...pages.entries()].map(([targetId, p]) => ({
            targetId,
            type: "page",
            url: p.url,
            title: p.title,
          })),
        };

      case "Target.createTarget": {
        const targetId = `T_NEW_${nextTargetNum++}`;
        const url = String(frame.params?.url ?? "about:blank");
        pages.set(targetId, {
          url,
          title: "",
          viewport: { width: 1280, height: 800 },
          captchaRect: null,
          history: [{ id: 1, url }],
          historyIndex: 0,
        });
        return { targetId };
      }

      case "Target.attachToTarget": {
        const targetId = String(frame.params?.targetId ?? "");
        const existingSid = targetToSession.get(targetId);
        if (existingSid) return { sessionId: existingSid };
        const sessionId = `S${nextSessNum++}`;
        sessionToTarget.set(sessionId, targetId);
        targetToSession.set(targetId, sessionId);
        return { sessionId };
      }

      case "Page.getFrameTree":
        return { frameTree: { frame: { id: `F_${tid ?? "main"}`, url: page?.url ?? "about:blank" } } };

      case "Page.createIsolatedWorld":
        return { executionContextId: 101 };

      case "Page.getLayoutMetrics":
        return {
          cssLayoutViewport: {
            clientWidth: page?.viewport.width ?? 1280,
            clientHeight: page?.viewport.height ?? 800,
          },
        };

      case "Runtime.evaluate": {
        const expr = String(frame.params?.expression ?? "");
        // Handoff metadata + captcha_rect probe
        if (expr.includes("captcha_rect")) {
          return {
            result: {
              type: "object",
              value: {
                url: page?.url ?? "about:blank",
                title: page?.title ?? "",
                viewport: page?.viewport ?? { width: 1280, height: 800 },
                captcha_rect: page?.captchaRect ?? null,
              },
            },
          };
        }
        // Page extractor RawWalkerOutput (used when handoff_remote refreshes digest on completion)
        return {
          result: {
            type: "object",
            value: {
              url: page?.url ?? "about:blank",
              title: page?.title ?? "",
              scopeUsed: "main",
              collapsedSummary: [],
              headings: [{ level: "h1", text: page?.title ?? "Home" }],
              alerts: [],
              bodySnippet: "Welcome to dashboard",
              hasClosedShadowCandidates: false,
              elements: [
                {
                  tag: "button",
                  role: "button",
                  name: "Continue",
                  inMain: true,
                  cssPath: "#continue",
                  rect: { x: 100, y: 200, width: 120, height: 36 },
                },
              ],
            },
          },
        };
      }

      case "Page.getNavigationHistory":
        return {
          currentIndex: page?.historyIndex ?? 0,
          entries: page?.history ?? [],
        };

      case "Page.navigateToHistoryEntry": {
        if (page) {
          const entryId = Number(frame.params?.entryId);
          const idx = page.history.findIndex((e) => e.id === entryId);
          if (idx >= 0) {
            page.historyIndex = idx;
            page.url = page.history[idx]!.url;
          }
        }
        return {};
      }

      default:
        return {};
    }
  });

  const client = new CdpClient(transport);
  const cfg = resolveConfig(
    {
      host: "127.0.0.1",
      port: 0,
      token: TOKEN,
      userDataDir: join(tmpDir, `prof-${Math.random().toString(16).slice(2)}`),
      downloadDir: join(tmpDir, "dl"),
      idleTimeoutSec: opts.idleTimeoutSec ?? 180,
      handoffHookUrl: opts.hookUrl,
      handoffHookTokenFile: opts.hookTokenFile,
      handoffHookHeader: opts.hookHeader,
    },
    false
  );

  const lifecycle = new BrowserLifecycle(cfg, {
    pollIntervalMs: opts.pollIntervalMs ?? 0,
    initialFrameFallbackMs: opts.initialFrameFallbackMs ?? 0,
    webhookTimeoutMs: opts.webhookTimeoutMs ?? 1500,
    fetchImpl: opts.fetchImpl,
  });
  await lifecycle.attachCdpClient(client, { externalOwner: false });

  return { transport, client, lifecycle, pages, sessionToTarget, targetToSession };
}

async function readSseUntil(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  predicate: (collected: string) => boolean,
  timeoutMs = 3000
): Promise<string> {
  const decoder = new TextDecoder();
  let collected = "";
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    const remaining = Math.max(10, deadline - Date.now());
    const result = await Promise.race([
      reader.read(),
      new Promise<null>((r) => setTimeout(() => r(null), remaining)),
    ]);
    if (result === null) break;
    if (result.done) break;
    collected += decoder.decode(result.value, { stream: true });
    if (predicate(collected)) return collected;
  }
  return collected;
}

afterAll(() => {
  rmSync(tmpDir, { recursive: true, force: true });
});

describe("Remote Browser Handoff (HandoffManager, Idle Inhibit, Input Privacy, Webhooks, SSE & MCP)", () => {
  test("utility helpers extract domain, detect material URL changes, and parse JPEG SOF dimensions", () => {
    expect(extractDomain("https://hsbc.mandatehq.com/login?x=1")).toBe("hsbc.mandatehq.com");
    expect(extractDomain("about:blank")).toBe("");
    expect(hasMaterialUrlChange("https://a.com/login", "https://a.com/login#hash")).toBe(false);
    expect(hasMaterialUrlChange("https://a.com/login?a=1", "https://a.com/login?a=2")).toBe(false);
    expect(hasMaterialUrlChange("https://a.com/login", "https://a.com/dashboard")).toBe(true);
    expect(hasMaterialUrlChange("https://a.com/login", "https://b.com/login")).toBe(true);
    expect(parseJpegDimensions(SAMPLE_JPEG_640x400_B64)).toEqual({ width: 640, height: 400 });
    expect(parseJpegDimensions("not-a-jpeg")).toBeNull();
  });

  test("HandoffManager lifecycle, screencast ACK, captcha_rect, max-4 cap, 1-per-tab reuse, and ZERO Runtime.enable", async () => {
    const h = await createMockHarness({
      initialTabs: [
        { targetId: "T1", url: "https://hsbc.mandatehq.com/login", title: "HSBC Login", captchaRect: { x: 400, y: 320, width: 304, height: 78 } },
        { targetId: "T2", url: "https://site2.example/auth", title: "Site 2", captchaRect: null },
        { targetId: "T3", url: "https://site3.example/auth", title: "Site 3", captchaRect: null },
        { targetId: "T4", url: "https://site4.example/auth", title: "Site 4", captchaRect: null },
        { targetId: "T5", url: "https://site5.example/auth", title: "Site 5", captchaRect: null },
      ],
    });

    try {
      const s1 = await h.lifecycle.handoff.start({
        tabId: "T1",
        reason: "Solve reCAPTCHA & log in",
        timeoutSec: 300,
      });

      // Exact summary shape
      expect(Object.keys(s1).sort()).toEqual([
        "captcha_rect",
        "created_at",
        "domain",
        "expires_at",
        "id",
        "reason",
        "status",
        "tab_id",
        "timed_out_wait",
        "title",
        "url",
        "viewport",
      ]);
      expect(s1.id).toMatch(/^ho_[0-9a-f]{16}$/);
      expect(s1.tab_id).toBe("T1");
      expect(s1.domain).toBe("hsbc.mandatehq.com");
      expect(s1.reason).toBe("Solve reCAPTCHA & log in");
      expect(s1.status).toBe("active");
      expect(s1.viewport).toEqual({ width: 1280, height: 800 });
      expect(s1.captcha_rect).toEqual({ x: 400, y: 320, width: 304, height: 78 });
      expect(s1.timed_out_wait).toBe(false);
      expect(s1.expires_at - s1.created_at).toBe(300_000);

      // Verify Page.startScreencast params
      const startFrame = h.transport.sentFrames.find((f) => f.method === "Page.startScreencast");
      expect(startFrame?.params).toEqual({
        format: "jpeg",
        quality: 75,
        maxWidth: 1280,
        everyNthFrame: 1,
      });

      // Emit CDP screencastFrame and confirm immediate Page.screencastFrameAck + frame tracking
      const sid1 = h.targetToSession.get("T1")!;
      h.transport.emitEvent(
        "Page.screencastFrame",
        {
          data: SAMPLE_JPEG_640x400_B64,
          metadata: { deviceWidth: 1280, deviceHeight: 800, timestamp: 1797532801.25 },
          sessionId: 77,
        },
        sid1
      );
      await new Promise((r) => setTimeout(r, 15));

      const ackFrame = h.transport.sentFrames.find((f) => f.method === "Page.screencastFrameAck");
      expect(ackFrame?.params).toEqual({ sessionId: 77 });
      const latest = h.lifecycle.handoff.getLatestFrame(s1.id);
      expect(latest).toEqual({
        seq: 1,
        b64: SAMPLE_JPEG_640x400_B64,
        width: 640,
        height: 400,
        device_width: 1280,
        device_height: 800,
        timestamp_ms: 1797532801250,
      });

      // 1 active per tab_id: starting again on T1 reuses same session ID
      const s1Again = await h.lifecycle.handoff.start({
        tabId: "T1",
        reason: "Updated prompt",
      });
      expect(s1Again.id).toBe(s1.id);
      expect(s1Again.reason).toBe("Updated prompt");
      expect(h.lifecycle.handoff.activeCount).toBe(1);

      // Fill up to 4 concurrent sessions
      const s2 = await h.lifecycle.handoff.start({ tabId: "T2" });
      const s3 = await h.lifecycle.handoff.start({ tabId: "T3" });
      const s4 = await h.lifecycle.handoff.start({ tabId: "T4" });
      expect(h.lifecycle.handoff.activeCount).toBe(4);

      // 5th distinct tab hits concurrency limit (429)
      let limitErr: unknown;
      try {
        await h.lifecycle.handoff.start({ tabId: "T5" });
      } catch (e) {
        limitErr = e;
      }
      expect(limitErr).toBeInstanceOf(HandoffError);
      expect((limitErr as HandoffError).statusCode).toBe(429);

      // Complete s1 and verify Page.stopScreencast + activeCount decrements
      const doneSummary = await h.lifecycle.handoff.complete(s1.id, "done");
      expect(doneSummary.status).toBe("done");
      expect(h.lifecycle.handoff.activeCount).toBe(3);
      expect(h.transport.sentFrames.some((f) => f.method === "Page.stopScreencast" && f.sessionId === sid1)).toBe(true);

      // Idempotent second complete does not fail
      const doneAgain = await h.lifecycle.handoff.complete(s1.id, "done");
      expect(doneAgain.status).toBe("done");

      // Cancel remaining
      await h.lifecycle.handoff.complete(s2.id, "cancelled");
      await h.lifecycle.handoff.complete(s3.id, "cancelled");
      await h.lifecycle.handoff.complete(s4.id, "cancelled");
      expect(h.lifecycle.handoff.activeCount).toBe(0);

      // Strict stealth invariant: ZERO Runtime.enable ever sent!
      expect(h.client.stats.runtimeEnableAttempts).toBe(0);
      expect(h.transport.sentFrames.map((f) => f.method)).not.toContain("Runtime.enable");
    } finally {
      await h.lifecycle.shutdown();
    }
  });

  test("BrowserLifecycle idle-sleep timer is inhibited while any handoff is active and restored after all end", async () => {
    const h = await createMockHarness({
      idleTimeoutSec: 30,
      initialTabs: [
        { targetId: "T1", url: "https://a.example", title: "A" },
        { targetId: "T2", url: "https://b.example", title: "B" },
      ],
    });

    try {
      const future = Date.now() + 120_000;
      expect(h.lifecycle.isIdleInhibited).toBe(false);
      expect(h.lifecycle.hasIdleTimerRunning).toBe(true);
      expect(h.lifecycle.isIdleSleepEligible(future)).toBe(true);

      const s1 = await h.lifecycle.handoff.start({ tabId: "T1" });
      expect(h.lifecycle.isIdleInhibited).toBe(true);
      expect(h.lifecycle.hasIdleTimerRunning).toBe(false);
      expect(h.lifecycle.isIdleSleepEligible(future)).toBe(false);
      const statusActive = await h.lifecycle.getStatus();
      expect(statusActive.waitingForHuman).toBe(true);
      expect(statusActive.activeHandoffs).toBe(1);

      const s2 = await h.lifecycle.handoff.start({ tabId: "T2" });
      expect(h.lifecycle.isIdleInhibited).toBe(true);

      // Ending only 1 of 2 handoffs keeps idle timer inhibited
      await h.lifecycle.handoff.complete(s1.id, "done");
      expect(h.lifecycle.isIdleInhibited).toBe(true);
      expect(h.lifecycle.hasIdleTimerRunning).toBe(false);
      expect(h.lifecycle.isIdleSleepEligible(future)).toBe(false);

      // Ending the last handoff restores idle timer and resets activity timestamp
      await h.lifecycle.handoff.complete(s2.id, "cancelled");
      expect(h.lifecycle.isIdleInhibited).toBe(false);
      expect(h.lifecycle.hasIdleTimerRunning).toBe(true);
      expect(h.lifecycle.isIdleSleepEligible(Date.now() + 1_000)).toBe(false);
      expect(h.lifecycle.isIdleSleepEligible(Date.now() + 45_000)).toBe(true);
    } finally {
      await h.lifecycle.shutdown();
    }
  });

  test("auto-expires session after timeout_sec, stops screencast, fires expired webhook, and releases idle hold", async () => {
    const receivedHooks: Array<{ payload: HandoffWebhookPayload; token: string | null }> = [];
    const hookTokenFile = join(tmpDir, "hook-token-exp");
    writeFileSync(hookTokenFile, "  secret-hook-tok-123  \n", { mode: 0o600 });

    const hookSrv = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(req) {
        receivedHooks.push({
          payload: (await req.json()) as HandoffWebhookPayload,
          token: req.headers.get("x-pc-local-token"),
        });
        return new Response("ok");
      },
    });

    const h = await createMockHarness({
      hookUrl: `http://127.0.0.1:${hookSrv.port}/hook`,
      hookTokenFile,
    });

    try {
      const s = await h.lifecycle.handoff.start({ tabId: "T1", timeoutSec: 0.12 });
      expect(h.lifecycle.isIdleInhibited).toBe(true);

      const states: string[] = [];
      let closed = false;
      h.lifecycle.handoff.subscribe(s.id, {
        onState: (sum) => states.push(sum.status),
        onFrame: () => {},
        onClose: () => {
          closed = true;
        },
      });

      await new Promise((r) => setTimeout(r, 250));
      await h.lifecycle.handoff.flushWebhooks();

      expect(h.lifecycle.handoff.get(s.id)?.status).toBe("expired");
      expect(h.lifecycle.handoff.activeCount).toBe(0);
      expect(h.lifecycle.isIdleInhibited).toBe(false);
      expect(states).toContain("expired");
      expect(closed).toBe(true);

      expect(receivedHooks.map((x) => x.payload.event)).toEqual(["created", "expired"]);
      expect(receivedHooks[0]!.token).toBe("secret-hook-tok-123");
      expect(receivedHooks[1]!.payload.session.status).toBe("expired");
    } finally {
      hookSrv.stop(true);
      await h.lifecycle.shutdown();
    }
  });

  test("unreachable webhook URL never crashes start/complete/daemon", async () => {
    const h = await createMockHarness({
      hookUrl: "http://127.0.0.1:1/unreachable",
      webhookTimeoutMs: 250,
    });
    try {
      const s = await h.lifecycle.handoff.start({ tabId: "T1" });
      const done = await h.lifecycle.handoff.complete(s.id, "done");
      await h.lifecycle.handoff.flushWebhooks();
      expect(done.status).toBe("done");
    } finally {
      await h.lifecycle.shutdown();
    }
  });

  test("dispatches all CDP input types accurately, rejects invalid payloads, and NEVER logs secrets", async () => {
    const h = await createMockHarness();
    const srv: RunningHttpServer = await startHttpDaemonServer(h.lifecycle, { ssePingIntervalMs: 0 });

    const secretPassword = "SuperSecret!BankPassword#987654";
    const secretOtp = "849201";
    const capturedLogs: string[] = [];

    const origConsoleLog = console.log;
    const origConsoleWarn = console.warn;
    const origConsoleError = console.error;
    const origStdoutWrite = process.stdout.write.bind(process.stdout);
    const origStderrWrite = process.stderr.write.bind(process.stderr);

    console.log = (...args: unknown[]) => capturedLogs.push(args.map(String).join(" "));
    console.warn = (...args: unknown[]) => capturedLogs.push(args.map(String).join(" "));
    console.error = (...args: unknown[]) => capturedLogs.push(args.map(String).join(" "));
    process.stdout.write = ((chunk: string | Uint8Array) => {
      capturedLogs.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"));
      return true;
    }) as typeof process.stdout.write;
    process.stderr.write = ((chunk: string | Uint8Array) => {
      capturedLogs.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"));
      return true;
    }) as typeof process.stderr.write;

    try {
      const createResp = await fetch(`${srv.url}/handoff`, {
        method: "POST",
        headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
        body: JSON.stringify({ tab_id: "T1", reason: "Enter bank OTP" }),
      });
      expect(createResp.status).toBe(201);
      const summary = (await createResp.json()) as HandoffSessionSummary;

      const sentBefore = h.transport.sentFrames.length;

      // Batch all input types via POST /handoff/:id/input
      const inputResp = await fetch(`${srv.url}/handoff/${summary.id}/input`, {
        method: "POST",
        headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
        body: JSON.stringify({
          events: [
            { type: "click", x: 412, y: 350, button: "left", clickCount: 1 },
            { type: "mousedown", x: 100, y: 200, button: "left" },
            { type: "mousemove", x: 250, y: 200 },
            { type: "mouseup", x: 250, y: 200, button: "left" },
            { type: "wheel", x: 400, y: 400, deltaX: 0, deltaY: 240 },
            { type: "text", text: secretPassword },
            { type: "text", text: secretOtp },
            { type: "key", key: "Enter" },
            { type: "key", key: "Backspace", modifiers: 2 },
            { type: "back" },
            { type: "forward" },
            { type: "reload", ignoreCache: true },
          ],
        }),
      });
      expect(inputResp.status).toBe(200);
      const inputJson = (await inputResp.json()) as { ok: boolean };
      expect(inputJson).toEqual({ ok: true });

      const newFrames = h.transport.sentFrames.slice(sentBefore);
      const mouseEvents = newFrames
        .filter((f) => f.method === "Input.dispatchMouseEvent")
        .map((f) => f.params as Record<string, unknown>);

      // click => mouseMoved, mousePressed, mouseReleased
      expect(mouseEvents[0]?.type).toBe("mouseMoved");
      expect(mouseEvents[1]).toMatchObject({ type: "mousePressed", x: 412, y: 350, button: "left", clickCount: 1 });
      expect(mouseEvents[2]).toMatchObject({ type: "mouseReleased", x: 412, y: 350, button: "left", clickCount: 1 });

      // slider drag => mousePressed(buttons:1), mouseMoved(buttons:1), mouseReleased(buttons:0)
      expect(mouseEvents[3]).toMatchObject({ type: "mousePressed", x: 100, y: 200, buttons: 1 });
      expect(mouseEvents[4]).toMatchObject({ type: "mouseMoved", x: 250, y: 200, buttons: 1, button: "left" });
      expect(mouseEvents[5]).toMatchObject({ type: "mouseReleased", x: 250, y: 200, buttons: 0 });

      // wheel
      expect(mouseEvents[6]).toMatchObject({ type: "mouseWheel", x: 400, y: 400, deltaX: 0, deltaY: 240 });

      // text => Input.insertText
      const textFrames = newFrames.filter((f) => f.method === "Input.insertText");
      expect(textFrames.map((f) => (f.params as { text: string }).text)).toEqual([
        secretPassword,
        secretOtp,
      ]);

      // key => keyDown + keyUp
      const keyFrames = newFrames
        .filter((f) => f.method === "Input.dispatchKeyEvent")
        .map((f) => f.params as Record<string, unknown>);
      expect(keyFrames[0]).toMatchObject({ type: "keyDown", key: "Enter", text: "\r" });
      expect(keyFrames[1]).toMatchObject({ type: "keyUp", key: "Enter" });
      expect(keyFrames[2]).toMatchObject({ type: "keyDown", key: "Backspace", modifiers: 2 });
      expect(keyFrames[3]).toMatchObject({ type: "keyUp", key: "Backspace", modifiers: 2 });

      // back / forward / reload
      expect(newFrames.filter((f) => f.method === "Page.navigateToHistoryEntry").length).toBe(2);
      expect(newFrames.some((f) => f.method === "Page.reload")).toBe(true);

      // Invalid payloads rejected cleanly without echoing secret text
      const bad1 = await fetch(`${srv.url}/handoff/${summary.id}/input`, {
        method: "POST",
        headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
        body: JSON.stringify({ event: { type: "click", x: "bad", y: 10 } }),
      });
      expect(bad1.status).toBe(400);

      const bad2 = await fetch(`${srv.url}/handoff/${summary.id}/input`, {
        method: "POST",
        headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
        body: `{"event":{"type":"text","text":"${secretPassword}"`, // malformed JSON containing secret!
      });
      expect(bad2.status).toBe(400);
      const bad2Text = await bad2.text();
      expect(bad2Text).not.toContain(secretPassword);

      // Confirm ZERO secret leakage across all stdout/stderr/console logs and session state!
      const allLogged = capturedLogs.join("\n");
      expect(allLogged).not.toContain(secretPassword);
      expect(allLogged).not.toContain(secretOtp);
      const summaryJsonStr = JSON.stringify(h.lifecycle.handoff.get(summary.id));
      expect(summaryJsonStr).not.toContain(secretPassword);
      expect(summaryJsonStr).not.toContain(secretOtp);
    } finally {
      console.log = origConsoleLog;
      console.warn = origConsoleWarn;
      console.error = origConsoleError;
      process.stdout.write = origStdoutWrite;
      process.stderr.write = origStderrWrite;
      await srv.stop();
      await h.lifecycle.shutdown();
    }
  });

  test("HTTP route auth, SSE framing, heartbeat, live updates, disconnect cleanup, and standalone viewer HTML", async () => {
    const receivedHooks: HandoffWebhookPayload[] = [];
    const hookSrv = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(req) {
        receivedHooks.push((await req.json()) as HandoffWebhookPayload);
        return new Response("ok");
      },
    });

    const h = await createMockHarness({
      hookUrl: `http://127.0.0.1:${hookSrv.port}/hook`,
    });
    const srv = await startHttpDaemonServer(h.lifecycle, { ssePingIntervalMs: 40 });

    try {
      // 1. Auth enforced on all handoff routes
      expect((await fetch(`${srv.url}/handoff`)).status).toBe(401);
      expect((await fetch(`${srv.url}/handoff`, { method: "POST", body: "{}" })).status).toBe(401);
      expect((await fetch(`${srv.url}/handoff?token=${TOKEN}`)).status).toBe(401); // query token NOT accepted on API routes
      expect((await fetch(`${srv.url}/handoff/ho_missing/stream`)).status).toBe(401);
      expect((await fetch(`${srv.url}/handoff/ho_missing/view`)).status).toBe(401);
      expect((await fetch(`${srv.url}/handoff/ho_missing/view?token=wrong`)).status).toBe(401);

      // Evil Origin blocked even with valid Bearer token
      const badOrigin = await fetch(`${srv.url}/handoff`, {
        headers: { authorization: `Bearer ${TOKEN}`, origin: "https://evil.example" },
      });
      expect(badOrigin.status).toBe(403);

      // 2. Create session via POST /handoff
      const postResp = await fetch(`${srv.url}/handoff`, {
        method: "POST",
        headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
        body: JSON.stringify({ tab_id: "T1", reason: "Solve Turnstile", quality: 80, max_width: 1024 }),
      });
      expect(postResp.status).toBe(201);
      const created = (await postResp.json()) as HandoffSessionSummary;

      // 3. GET /handoff and GET /handoff/:id
      const listResp = await fetch(`${srv.url}/handoff`, {
        headers: { authorization: `Bearer ${TOKEN}` },
      });
      expect(listResp.status).toBe(200);
      const listData = (await listResp.json()) as { sessions: HandoffSessionSummary[] };
      expect(listData.sessions.map((s) => s.id)).toEqual([created.id]);

      const getResp = await fetch(`${srv.url}/handoff/${created.id}`, {
        headers: { authorization: `Bearer ${TOKEN}` },
      });
      expect(getResp.status).toBe(200);
      expect((await getResp.json() as HandoffSessionSummary).id).toBe(created.id);

      const get404 = await fetch(`${srv.url}/handoff/ho_doesnotexist`, {
        headers: { authorization: `Bearer ${TOKEN}` },
      });
      expect(get404.status).toBe(404);

      // 4. Standalone HTML viewer via ?token=... AND Bearer header
      const viewQueryResp = await fetch(`${srv.url}/handoff/${created.id}/view?token=${TOKEN}`);
      expect(viewQueryResp.status).toBe(200);
      expect(viewQueryResp.headers.get("content-type")).toContain("text/html");
      expect(viewQueryResp.headers.get("referrer-policy")).toBe("no-referrer");
      const html = await viewQueryResp.text();
      expect(html).toContain("rawcdp Handoff");
      expect(html).toContain(created.id);
      expect(html).not.toMatch(/https?:\/\/cdn\./i);

      // Validate inline JS syntax inside rendered viewer HTML!
      const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
      expect(scriptMatch?.[1]).toBeTruthy();
      expect(() => new Function(scriptMatch![1]!)).not.toThrow();

      const viewBearerResp = await fetch(`${srv.url}/handoff/${created.id}/view`, {
        headers: { authorization: `Bearer ${TOKEN}` },
      });
      expect(viewBearerResp.status).toBe(200);

      // 5. Buffer a frame BEFORE SSE connects so we verify immediate buffered frame delivery
      const sid1 = h.targetToSession.get("T1")!;
      h.transport.emitEvent(
        "Page.screencastFrame",
        {
          data: SAMPLE_JPEG_640x400_B64,
          metadata: { deviceWidth: 1280, deviceHeight: 800, timestamp: 1797532810 },
          sessionId: 1,
        },
        sid1
      );
      await new Promise((r) => setTimeout(r, 15));

      // 6. Connect SSE client #1, verify headers, initial state + buffered frame + ping + URL nav update + disconnect cleanup
      const ac1 = new AbortController();
      const sse1 = await fetch(`${srv.url}/handoff/${created.id}/stream`, {
        headers: { authorization: `Bearer ${TOKEN}` },
        signal: ac1.signal,
      });
      expect(sse1.status).toBe(200);
      expect(sse1.headers.get("content-type")).toBe("text/event-stream");
      expect(sse1.headers.get("cache-control")).toBe("no-cache, no-transform");
      expect(sse1.headers.get("x-accel-buffering")).toBe("no");
      expect(h.lifecycle.handoff.getListenerCount(created.id)).toBe(1);

      const reader1 = sse1.body!.getReader();
      // Trigger a material navigation while connected -> should push event: state + updated webhook
      h.pages.get("T1")!.url = "https://hsbc.mandatehq.com/dashboard";
      h.transport.emitEvent(
        "Page.frameNavigated",
        { frame: { id: "F_T1", url: "https://hsbc.mandatehq.com/dashboard" } },
        sid1
      );

      const chunk1 = await readSseUntil(
        reader1,
        (s) =>
          s.includes("event: state") &&
          s.includes("event: frame") &&
          s.includes(": ping") &&
          s.includes("/dashboard"),
        2000
      );
      expect(chunk1).toContain("event: state\ndata: ");
      expect(chunk1).toContain(`"b64":"${SAMPLE_JPEG_640x400_B64}"`);
      expect(chunk1).toContain(": ping\n\n");
      expect(chunk1).toContain("https://hsbc.mandatehq.com/dashboard");

      // Abort SSE client #1 and confirm listener is cleanly removed!
      ac1.abort();
      await reader1.cancel().catch(() => {});
      await new Promise((r) => setTimeout(r, 40));
      expect(h.lifecycle.handoff.getListenerCount(created.id)).toBe(0);

      // 7. Connect SSE client #2, complete session via POST /handoff/:id/complete, confirm terminal state + clean close
      const sse2 = await fetch(`${srv.url}/handoff/${created.id}/stream`, {
        headers: { authorization: `Bearer ${TOKEN}` },
      });
      const reader2 = sse2.body!.getReader();

      const compResp = await fetch(`${srv.url}/handoff/${created.id}/complete`, {
        method: "POST",
        headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
        body: JSON.stringify({ status: "done", note: "Solved!" }),
      });
      expect(compResp.status).toBe(200);
      const compJson = (await compResp.json()) as HandoffSessionSummary;
      expect(compJson.status).toBe("done");

      const chunk2 = await readSseUntil(reader2, (s) => s.includes('"status":"done"'), 1500);
      expect(chunk2).toContain('"status":"done"');

      // Input after completion returns 409
      const lateInput = await fetch(`${srv.url}/handoff/${created.id}/input`, {
        method: "POST",
        headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
        body: JSON.stringify({ event: { type: "click", x: 10, y: 10 } }),
      });
      expect(lateInput.status).toBe(409);

      // Webhooks fired: created -> updated -> completed
      await h.lifecycle.handoff.flushWebhooks();
      expect(receivedHooks.map((e) => e.event)).toEqual(["created", "updated", "completed"]);
      expect(receivedHooks[2]!.timed_out_wait).toBe(false);
    } finally {
      hookSrv.stop(true);
      await srv.stop();
      await h.lifecycle.shutdown();
    }
  });

  test("MCP browser_session(action='handoff_remote') handles both in-turn completion and timed_out_wait transition", async () => {
    const receivedHooks: HandoffWebhookPayload[] = [];
    const customHeader = "X-Custom-Handoff-Auth";
    const hookTokenFile = join(tmpDir, "hook-token-mcp");
    writeFileSync(hookTokenFile, "mcp-hook-secret\n", { mode: 0o600 });
    const receivedHeaders: Array<string | null> = [];

    const hookSrv = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(req) {
        receivedHeaders.push(req.headers.get(customHeader.toLowerCase()));
        receivedHooks.push((await req.json()) as HandoffWebhookPayload);
        return new Response("ok");
      },
    });

    const h = await createMockHarness({
      hookUrl: `http://127.0.0.1:${hookSrv.port}/hook`,
      hookTokenFile,
      hookHeader: customHeader,
    });

    try {
      // Schema exposes handoff_remote + reason/timeout_sec/wait_sec
      const sessionTool = getMcpTools(false).find((t) => t.name === "browser_session")!;
      const props = sessionTool.inputSchema.properties as Record<string, Record<string, unknown>>;
      expect(props.action!.enum).toContain("handoff_remote");
      expect(props.reason).toBeDefined();
      expect(props.timeout_sec).toBeDefined();
      expect(props.wait_sec).toBeDefined();

      // Case 1: User completes within wait_sec -> returns status + fresh page digest in same turn
      const pendingCall = dispatchToolCall(h.lifecycle, "browser_session", {
        action: "handoff_remote",
        tab_id: "T1",
        reason: "Solve CAPTCHA",
        timeout_sec: 120,
        wait_sec: 5,
      });

      // Wait briefly for session to be created, then simulate navigation + human clicking Done
      await new Promise((r) => setTimeout(r, 30));
      const active1 = h.lifecycle.handoff.list()[0]!;
      expect(active1).toBeDefined();
      h.pages.get("T1")!.url = "https://hsbc.mandatehq.com/account";
      h.pages.get("T1")!.title = "Account Home";
      await h.lifecycle.handoff.complete(active1.id, "done", "CAPTCHA solved");

      const res1 = await pendingCall;
      expect(res1.isError).toBeUndefined();
      expect(res1.text).toContain('"status": "done"');
      expect(res1.text).toContain('"url": "https://hsbc.mandatehq.com/account"');
      expect(res1.text).toContain('"note": "CAPTCHA solved"');
      expect(res1.text).toContain("@e1"); // Fresh digest included!

      // Case 2: wait_sec times out while session remains active -> sets timed_out_wait=true WITHOUT closing
      const res2 = await dispatchToolCall(h.lifecycle, "browser_session", {
        action: "handoff_remote",
        tab_id: "T1",
        reason: "Approve 2FA on phone",
        timeout_sec: 120,
        wait_sec: 0.05,
      });
      const waitPayload = JSON.parse(res2.text) as {
        status: string;
        handoff_id: string;
        url: string;
        expires_at: number;
        note: string;
      };
      expect(waitPayload.status).toBe("waiting");
      expect(waitPayload.handoff_id).toMatch(/^ho_/);
      expect(waitPayload.note).toContain("session remains active");

      // Session is STILL active with timed_out_wait === true
      const stillActive = h.lifecycle.handoff.get(waitPayload.handoff_id)!;
      expect(stillActive.status).toBe("active");
      expect(stillActive.timed_out_wait).toBe(true);
      expect(h.lifecycle.isIdleInhibited).toBe(true);

      // When user later completes it, webhook includes timed_out_wait: true!
      await h.lifecycle.handoff.complete(waitPayload.handoff_id, "done");
      await h.lifecycle.handoff.flushWebhooks();

      const lastHook = receivedHooks[receivedHooks.length - 1]!;
      expect(lastHook.event).toBe("completed");
      expect(lastHook.timed_out_wait).toBe(true);
      expect(lastHook.session.timed_out_wait).toBe(true);
      expect(receivedHeaders.every((v) => v === "mcp-hook-secret")).toBe(true);
    } finally {
      hookSrv.stop(true);
      await h.lifecycle.shutdown();
    }
  });

  test("CLI handoff start | list | complete works against running daemon", async () => {
    const h = await createMockHarness();
    const srv = await startHttpDaemonServer(h.lifecycle, { ssePingIntervalMs: 0 });
    const outChunks: string[] = [];
    const origStdoutWrite = process.stdout.write.bind(process.stdout);
    process.stdout.write = ((chunk: string | Uint8Array) => {
      outChunks.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"));
      return true;
    }) as typeof process.stdout.write;

    try {
      const common = ["--host", "127.0.0.1", "--port", String(srv.port), "--token", TOKEN, "--no-auto-daemon"];

      // start
      outChunks.length = 0;
      const code1 = await runCli(["handoff", "start", "--tab", "T1", "--reason", "CLI test", ...common]);
      expect(code1).toBe(0);
      const started = JSON.parse(outChunks.join("")) as HandoffSessionSummary;
      expect(started.id).toMatch(/^ho_/);
      expect(started.reason).toBe("CLI test");

      // list
      outChunks.length = 0;
      const code2 = await runCli(["handoff", "list", ...common]);
      expect(code2).toBe(0);
      const listed = JSON.parse(outChunks.join("")) as { sessions: HandoffSessionSummary[] };
      expect(listed.sessions.map((s) => s.id)).toEqual([started.id]);

      // complete
      outChunks.length = 0;
      const code3 = await runCli(["handoff", "complete", started.id, "--status", "done", "--note", "All set", ...common]);
      expect(code3).toBe(0);
      const completed = JSON.parse(outChunks.join("")) as HandoffSessionSummary;
      expect(completed.status).toBe("done");
    } finally {
      process.stdout.write = origStdoutWrite;
      await srv.stop();
      await h.lifecycle.shutdown();
    }
  });
});
