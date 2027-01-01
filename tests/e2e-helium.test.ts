import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { detectAllBrowsers } from "../src/browser-detect.ts";
import { BrowserLifecycle } from "../src/browser/lifecycle.ts";
import { resolveConfig } from "../src/config.ts";
import { startHttpDaemonServer, type RunningHttpServer } from "../src/mcp/http-server.ts";
import {
  executeAct,
  executeInspect,
  executeNet,
  executeSession,
  executeTabs,
} from "../src/page/actions.ts";
import { executeFetch } from "../src/tier0/fetch.ts";

const hasBrowser = detectAllBrowsers().length > 0;
const suite = hasBrowser ? describe : describe.skip;

suite("Live Browser E2E (Isolated Temp Profile, Zero Runtime.enable)", () => {
  const workDir = mkdtempSync(join(tmpdir(), "hp-e2e-"));
  const profileDir = join(workDir, "profile");
  const downloadDir = join(workDir, "downloads");
  const secretDir = join(workDir, "secrets");
  const token = "e2e-bearer-token-0123456789abcdef";

  let mainSrv: ReturnType<typeof Bun.serve>;
  let oopifSrv: ReturnType<typeof Bun.serve>;
  let lifecycle: BrowserLifecycle;
  let httpServer: RunningHttpServer;
  const downloadBytes = Buffer.from("rawcdp-deterministic-download-payload-2026\n", "utf8");
  const expectedDownloadSha = createHash("sha256").update(downloadBytes).digest("hex");

  beforeAll(async () => {
    // Avoid blocking headless isolated temp profiles on a locked Linux desktop keyring.
    process.env.RAWCDP_PASSWORD_STORE ??= "basic";
    // Secondary origin for true cross-origin OOPIF testing
    oopifSrv = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch() {
        return new Response(
          `<!doctype html><html><body>
            <button id="oopif-btn" onclick="this.textContent='OOPIF Clicked'">Pay in Frame</button>
          </body></html>`,
          { headers: { "content-type": "text/html" } }
        );
      },
    });

    // Primary test app covering SPA XHR, Shadow DOM, non-ARIA pointer clickables, occlusion,
    // OTP input, JS dialogs, OOPIF, downloads, image blocking, and Runtime.enable trap
    mainSrv = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch(req) {
        const u = new URL(req.url);
        if (u.pathname === "/recovery") {
          return new Response(
            `<!doctype html><html><head><title>Recovery Lab</title>
            <style>
              body { margin: 0; padding: 24px; font-family: sans-serif; }
              #transient-overlay {
                position: fixed; left: 0; top: 0; width: 100%; height: 100%;
                background: rgba(0,0,0,0.5); z-index: 50; display: none;
              }
              #modal-backdrop {
                position: fixed; left: 0; top: 0; width: 100%; height: 100%;
                background: rgba(0,0,0,0.4); z-index: 60; display: none;
              }
              #blocking-dialog {
                position: fixed; left: 80px; top: 80px; width: 320px; padding: 16px;
                background: #fff; border: 2px solid #222; z-index: 61; display: none;
              }
            </style></head><body>
            <main>
              <h1>Recovery Test Page</h1>
              <button id="step-counter" onclick="this.dataset.clicks = String((Number(this.dataset.clicks || 0)) + 1); this.textContent = 'Count ' + this.dataset.clicks;">Count 0</button>
              <button id="transient-target" onclick="this.textContent='Transient Clicked'">Transient Target</button>
              <div id="transient-overlay">Loading Overlay</div>

              <div id="rerender-zone">
                <button id="dynamic-btn" onclick="this.textContent='Original Clicked'">Dynamic Action</button>
              </div>
              <button id="vanishing-btn">Vanishing Action</button>

              <form id="async-form" onsubmit="event.preventDefault(); document.getElementById('async-status').textContent='Async Submitted';">
                <input id="async-email" type="text" placeholder="Async email" oninput="setTimeout(() => { document.getElementById('async-submit').disabled = !this.value.trim(); }, 220);" />
                <button id="async-submit" type="submit" disabled>Async Submit</button>
                <div id="async-status"></div>
              </form>

              <form id="blocked-form">
                <input id="req-email" type="email" placeholder="Work Email" required />
                <div role="alert" class="error">Work email is required</div>
                <button id="stuck-submit" type="submit" disabled>Stuck Submit</button>
              </form>

              <button id="modal-covered-btn" onclick="this.textContent='Uncovered Clicked'">Behind Modal</button>
              <div id="modal-backdrop" class="overlay-scrim"></div>
              <div id="blocking-dialog" role="dialog" aria-modal="true" aria-label="Cookie Consent">
                <h2>Cookie Consent</h2>
                <button id="dismiss-modal-btn" onclick="document.getElementById('modal-backdrop').style.display='none'; document.getElementById('blocking-dialog').style.display='none';">Dismiss Cookies</button>
              </div>
            </main>
            </body></html>`,
            { headers: { "content-type": "text/html" } }
          );
        }
        if (u.pathname === "/actions") {
          return new Response(`<!doctype html><body>
            <button id="partial">Repost</button>
            <button id="word">Schedule post</button>
            <button id="exact">Post</button>
            <button id="xy" style="position:absolute;left:10px;top:100px;width:100px;height:40px">XY</button>
            <div id="editor" contenteditable="true">Hello <span contenteditable="false">@Sam</span>tail</div>
            <script>
              for (const type of ["click", "dblclick"]) {
                document.addEventListener(type, e => {
                  document.body.dataset.events = (document.body.dataset.events || "") +
                    e.target.id + ":" + type + e.detail + ",";
                });
              }
            </script>`, { headers: { "content-type": "text/html" } });
        }
        if (u.pathname === "/api/items") {
          const q = u.searchParams.get("q") ?? "";
          return Response.json({
            query: q,
            items: [
              { id: 1, title: `${q} Alpha`, price: 199 },
              { id: 2, title: `${q} Beta`, price: 349 },
            ],
          });
        }
        if (u.pathname === "/download/report.txt") {
          return new Response(downloadBytes, {
            headers: {
              "content-type": "application/octet-stream",
              "content-disposition": 'attachment; filename="report.txt"',
            },
          });
        }
        if (u.pathname === "/img/sample.png") {
          return new Response(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), {
            headers: { "content-type": "image/png" },
          });
        }
        if (u.pathname === "/fanout") {
          const n = u.searchParams.get("n") ?? "0";
          return new Response(
            `<!doctype html><html><head><title>Page ${n}</title></head><body><main><h1>Item ${n}</h1><p>Content for page ${n}</p></main></body></html>`,
            { headers: { "content-type": "text/html" } }
          );
        }
        return new Response(
          `<!doctype html><html><head><title>Pilot E2E App</title>
          <style>
            .chip { cursor: pointer; display: inline-block; padding: 6px 10px; border: 1px solid #333; }
            #blocker { position: fixed; left: 10px; top: 380px; width: 240px; height: 60px; background: rgba(0,0,0,0.8); color: #fff; z-index: 99; }
            #covered-btn { position: fixed; left: 20px; top: 390px; width: 160px; height: 36px; z-index: 1; }
          </style></head><body>
          <main>
            <h1>Pilot Test Lab</h1>
            <div id="trap"></div>
            <input id="search" type="search" placeholder="Search items" />
            <button id="search-btn">Find</button>
            <span id="pointer-chip" class="chip" onclick="this.textContent='Filter Active'">Fast Filter</span>
            <input id="verbatim" type="text" placeholder="Verbatim text" />
            <input id="verbatim-pw" type="password" placeholder="Verbatim password" />
            <textarea id="verbatim-area" placeholder="Verbatim area"></textarea>
            <input id="otp" type="tel" placeholder="Enter OTP" />
            <button id="alert-btn" onclick="alert('Hello from alert'); this.textContent='Alert Done'">Trigger Alert</button>
            <a id="dl-link" href="/download/report.txt">Download Report</a>
            <div id="shadow-host"></div>
            <div id="results" role="status"></div>
            <img src="/img/sample.png" width="40" height="40" />
            <button id="covered-btn">Hidden Action</button>
            <div id="blocker" role="dialog">Location Overlay Modal</div>
            <iframe src="http://localhost:${oopifSrv.port}/" width="240" height="80"></iframe>
          </main>
          <script>
            // Classic Runtime.enable console/Error.stack trap
            window.__trapHit = false;
            const err = new Error();
            Object.defineProperty(err, "stack", { get() { window.__trapHit = true; return ""; } });
            console.debug(err);
            document.getElementById("trap").textContent = "trap=" + window.__trapHit;

            // Open Shadow DOM button
            const host = document.getElementById("shadow-host");
            const sr = host.attachShadow({ mode: "open" });
            const sb = document.createElement("button");
            sb.id = "shadow-btn";
            sb.textContent = "Shadow Click";
            sb.onclick = () => { sb.textContent = "Shadow Clicked"; };
            sr.appendChild(sb);

            document.getElementById("search-btn").onclick = async () => {
              const q = document.getElementById("search").value;
              const r = await fetch("/api/items?q=" + encodeURIComponent(q));
              const d = await r.json();
              document.getElementById("results").textContent = "Found: " + d.items.map(i => i.title).join(", ");
            };
          </script>
          </body></html>`,
          { headers: { "content-type": "text/html" } }
        );
      },
    });

    const cfg = resolveConfig(
      {
        host: "127.0.0.1",
        port: 0,
        token,
        userDataDir: profileDir,
        downloadDir,
        secretDirs: [secretDir],
        transport: "pipe",
        mode: "headless",
        idleTimeoutSec: 0,
      },
      false
    );
    lifecycle = new BrowserLifecycle(cfg);
    httpServer = await startHttpDaemonServer(lifecycle);
  });

  afterAll(async () => {
    await httpServer?.stop();
    await lifecycle?.shutdown();
    mainSrv?.stop(true);
    oopifSrv?.stop(true);
    rmSync(workDir, { recursive: true, force: true });
  });

  test("pipe wake, stealth invariants, hybrid extraction (non-ARIA + Shadow DOM + OOPIF), and compound XHR capture", async () => {
    const appUrl = `http://127.0.0.1:${mainSrv.port}/`;
    const res = await executeAct(lifecycle, {
      steps: [
        { op: "goto", url: appUrl },
        { op: "type", target: { placeholder: "Search items" }, text: "widget" },
        { op: "click", target: { role: "button", name: "Find" } },
        { op: "wait_net", url_pattern: "/api/items" },
      ],
      capture_net: {
        url_pattern: "/api/items",
        pick: "items[].{title, price}",
      },
      return: "net+diff",
    });

    expect(res.isError).toBeUndefined();
    expect(res.text).toContain("widget Alpha");
    expect(res.text).toContain("199");

    // Verify stealth: webdriver === false, 0 Runtime.enable attempts, V8 console trap NOT hit, Chrome UA
    const evalStealth = await executeAct(lifecycle, {
      steps: [
        {
          op: "eval",
          js: `({
            webdriver: navigator.webdriver,
            ua: navigator.userAgent,
            trap: document.getElementById("trap")?.textContent
          })`,
        },
      ],
      return: "none",
    });
    expect(evalStealth.text).toContain('"webdriver":false');
    expect(evalStealth.text).not.toContain("HeadlessChrome");
    expect(evalStealth.text).toContain('"trap":"trap=false"');
    expect(lifecycle.cdpClient?.stats.runtimeEnableAttempts).toBe(0);

    // Hybrid inspect sees non-ARIA pointer chip, open Shadow DOM button, AND cross-origin OOPIF @f1e1!
    const insp = await executeInspect(lifecycle, { view: "digest", scope: "full" });
    expect(insp.text).toContain("Fast Filter");
    expect(insp.text).toContain("Shadow Click");
    expect(insp.text).toContain("@f1e1");
    expect(insp.text).toContain("Pay in Frame");

    // Click non-ARIA pointer chip + open Shadow DOM button + cross-origin OOPIF button in 1 batch!
    const multiClick = await executeAct(lifecycle, {
      steps: [
        { op: "click", target: { text: "Fast Filter" } },
        { op: "click", target: "#shadow-host >>> #shadow-btn" },
        { op: "click", target: "@f1e1" },
      ],
      return: "diff",
    });
    expect(multiClick.isError).toBeUndefined();
    expect(multiClick.text).toContain("Filter Active");
    expect(multiClick.text).toContain("Shadow Clicked");
    expect(multiClick.text).toContain("OOPIF Clicked");
  }, 20_000);

  test("actionability gate fails fast on occlusion and names the exact covering modal", async () => {
    const res = await executeAct(lifecycle, {
      steps: [{ op: "click", target: "#covered-btn" }],
      return: "diff",
    });
    expect(res.isError).toBe(true);
    expect(res.text).toContain("occluded");
    expect(res.text).toContain("Location Overlay Modal");
  }, 10_000);

  test("JS dialog auto-handler prevents freeze and surfaces DIALOG notice", async () => {
    const res = await executeAct(lifecycle, {
      steps: [{ op: "click", target: "#alert-btn" }],
      return: "diff",
    });
    expect(res.isError).toBeUndefined();
    expect(res.text).toContain("DIALOG [alert -> accepted]: \"Hello from alert\"");
    expect(res.text).toContain("Alert Done");
  }, 10_000);

  test("type_secret types into non-password OTP input and redacts across BOTH Turn 1 act and Turn 2 inspect", async () => {
    writeFileSync(join(workDir, "init"), ""); // ensure parent
    const { mkdirSync } = await import("node:fs");
    mkdirSync(secretDir, { recursive: true, mode: 0o700 });
    const secretFile = join(secretDir, "otp.txt");
    const secretOtp = "948271-SECRET-OTP";
    writeFileSync(secretFile, `${secretOtp}\n`, { mode: 0o600 });
    chmodSync(secretFile, 0o600);

    const actRes = await executeAct(lifecycle, {
      steps: [{ op: "type_secret", target: "#otp", secret_file: secretFile, keystrokes: false }],
      return: "diff",
    });
    expect(actRes.isError).toBeUndefined();
    expect(actRes.text).toContain(`type_secret(len=${secretOtp.length})`);
    expect(actRes.text).not.toContain(secretOtp);

    // Turn 2 inspect must ALSO keep the non-password <input type="tel"> value redacted!
    const inspRes = await executeInspect(lifecycle, { view: "digest" });
    expect(inspRes.text).not.toContain(secretOtp);

    // Confirm the actual DOM input genuinely received the exact secret length & hash
    const verifyHash = await executeAct(lifecycle, {
      steps: [
        {
          op: "eval",
          js: `document.getElementById("otp").value === ${JSON.stringify(secretOtp)}`,
        },
      ],
      return: "none",
    });
    expect(verifyHash.text).toContain("EVAL: true");
  }, 15_000);

  test("deterministic wait_download returns exact path, size, and verified SHA-256", async () => {
    const res = await executeAct(lifecycle, {
      steps: [
        { op: "click", target: "#dl-link" },
        { op: "wait_download", filename_pattern: "report\\.txt", timeout_ms: 8000 },
      ],
      return: "diff",
    });
    expect(res.isError).toBeUndefined();
    expect(res.text).toContain("DOWNLOAD COMPLETED:");
    expect(res.text).toContain("report.txt");
    expect(res.text).toContain(expectedDownloadSha.slice(0, 12));

    const dlPath = join(downloadDir, "report.txt");
    expect(existsSync(dlPath)).toBe(true);
    expect(readFileSync(dlPath).equals(downloadBytes)).toBe(true);
  }, 15_000);

  test("Set-of-Mark screenshot(annotate=true) returns valid JPEG and removes overlay cleanly", async () => {
    const shot = await executeInspect(lifecycle, { view: "screenshot", annotate: true });
    expect(shot.image).toBeDefined();
    expect(shot.image?.mimeType).toBe("image/jpeg");
    expect(shot.image!.dataBase64.length).toBeGreaterThan(500);

    // Confirm temporary overlay DOM node was removed cleanly
    const check = await executeAct(lifecycle, {
      steps: [{ op: "eval", js: `Boolean(document.getElementById("__hp_som_overlay__"))` }],
      return: "none",
    });
    expect(check.text).toContain("EVAL: false");
  }, 10_000);

  test("block_assets media and parallel fanout across 3 URLs work cleanly", async () => {
    const blk = await executeNet(lifecycle, { action: "block_assets", block_assets: "media" });
    expect(blk.text).toContain('"media"');
    await executeNet(lifecycle, { action: "block_assets", block_assets: "none" });

    const fan = await executeTabs(lifecycle, {
      action: "fanout",
      urls: [
        `http://127.0.0.1:${mainSrv.port}/fanout?n=1`,
        `http://127.0.0.1:${mainSrv.port}/fanout?n=2`,
        `http://127.0.0.1:${mainSrv.port}/fanout?n=3`,
      ],
      extract: "text",
      concurrency: 3,
    });
    expect(fan.isError).toBeUndefined();
    expect(fan.text).toContain("Content for page 1");
    expect(fan.text).toContain("Content for page 2");
    expect(fan.text).toContain("Content for page 3");
  }, 15_000);

  test("concurrent MCP HTTP sessions receive distinct isolated tabs + stdio shim forwards to shared daemon", async () => {
    const initSession = async () => {
      const r = await fetch(`${httpServer.url}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "c", version: "1" } },
        }),
      });
      return r.headers.get("mcp-session-id")!;
    };

    const [sid1, sid2] = await Promise.all([initSession(), initSession()]);
    expect(sid1).not.toBe(sid2);

    const callAct = (sid: string, n: number) =>
      fetch(`${httpServer.url}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${token}`,
          "mcp-session-id": sid,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: {
            name: "browser_act",
            arguments: { steps: [{ op: "goto", url: `http://127.0.0.1:${mainSrv.port}/fanout?n=${n}` }], return: "none" },
          },
        }),
      }).then((r) => r.json() as Promise<{ result: { content: Array<{ text: string }> } }>);

    const [r1, r2] = await Promise.all([callAct(sid1, 101), callAct(sid2, 202)]);
    const tab1 = r1.result.content[0]!.text.match(/tab=([^\s)]+)/)?.[1];
    const tab2 = r2.result.content[0]!.text.match(/tab=([^\s)]+)/)?.[1];
    expect(tab1).toBeTruthy();
    expect(tab2).toBeTruthy();
    expect(tab1).not.toBe(tab2);

    // Test stdio shim transparently forwarding to this running HTTP daemon!
    const shim = spawn(
      process.execPath,
      [
        join(import.meta.dir, "..", "src", "main.ts"),
        "mcp",
        "--host",
        "127.0.0.1",
        "--port",
        String(httpServer.port),
        "--token",
        token,
        "--no-auto-daemon",
      ],
      { stdio: ["pipe", "pipe", "pipe"] }
    );
    let stdout = "";
    shim.stdout.on("data", (d: Buffer) => {
      stdout += d.toString("utf8");
    });

    shim.stdin.write(
      `${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } })}\n`
    );
    shim.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" })}\n`);
    shim.stdin.end();
    await new Promise((r) => shim.once("exit", r));

    const lines = stdout.trim().split("\n").map((l) => JSON.parse(l));
    expect(lines.length).toBe(2);
    expect(lines[1].result.tools.length).toBe(5);

    // Clean up sessions
    await Promise.all([
      fetch(`${httpServer.url}/mcp`, { method: "DELETE", headers: { authorization: `Bearer ${token}`, "mcp-session-id": sid1 } }),
      fetch(`${httpServer.url}/mcp`, { method: "DELETE", headers: { authorization: `Bearer ${token}`, "mcp-session-id": sid2 } }),
    ]);
  }, 20_000);

  test("name ranks exact Post before Schedule post and Repost, then applies index", async () => {
    const target = { role: "button", name: " pOsT " };
    const res = await executeAct(lifecycle, {
      steps: [
        { op: "goto", url: `http://127.0.0.1:${mainSrv.port}/actions` },
        { op: "click", target },
        { op: "click", target: { ...target, index: 1 } },
        { op: "click", target: { ...target, index: 2 } },
        { op: "eval", js: "document.body.dataset.events" },
      ],
      return: "none",
    });
    expect(res.text).toContain("exact:click1,word:click1,partial:click1,");
  });

  test("dblclick and dblclick_xy deliver two clicks and a native double click each", async () => {
    const res = await executeAct(lifecycle, {
      steps: [
        { op: "goto", url: `http://127.0.0.1:${mainSrv.port}/actions` },
        { op: "dblclick", target: { role: "button", name: "Post" } },
        { op: "dblclick_xy", x: 60, y: 120 },
        { op: "eval", js: "document.body.dataset.events" },
      ],
      return: "none",
    });
    expect(res.text).toContain("exact:click1,exact:click2,exact:dblclick2,xy:click1,xy:click2,xy:dblclick2,");
  });

  test("clear:false keeps the caret after a noneditable mention without clicking", async () => {
    const res = await executeAct(lifecycle, {
      steps: [
        { op: "goto", url: `http://127.0.0.1:${mainSrv.port}/actions` },
        { op: "eval", js: `(() => {
          const editor = document.querySelector("#editor");
          editor.focus();
          document.getSelection().collapse(editor.lastChild, 0);
        })()` },
        { op: "type", target: "#editor", text: "!", clear: false },
        { op: "eval", js: `({ text: document.querySelector("#editor").textContent,
          clicked: !!document.body.dataset.events })` },
      ],
      return: "none",
    });
    expect(res.text).toContain("Hello @Sam!tail");
    expect(res.text).toContain('"clicked":false');
    expect(lifecycle.cdpClient?.stats.runtimeEnableAttempts).toBe(0);
  });

  test("Tier-0 browser_fetch reads JSON with pick projection + Browser.close leaves zero SingletonLock", async () => {
    const fRes = await executeFetch(lifecycle, {
      url: `http://127.0.0.1:${mainSrv.port}/api/items?q=tier0`,
      pick: "items[].title",
    });
    expect(fRes.isError).toBeUndefined();
    expect(fRes.text).toContain("tier0 Alpha");

    // Clean Browser.close via browser_session(sleep)
    const sleepRes = await executeSession(lifecycle, { action: "sleep" });
    expect(sleepRes.text).toContain('"slept": true');
    expect(lifecycle.isRunning).toBe(false);
    expect(existsSync(join(profileDir, "SingletonLock"))).toBe(false);
  }, 15_000);

  test("type and type_secret preserve every character with and without keystrokes", async () => {
    const appUrl = `http://127.0.0.1:${mainSrv.port}/`;
    const goto = await executeAct(lifecycle, { steps: [{ op: "goto", url: appUrl }], return: "none" });
    expect(goto.isError).toBeUndefined();

    // Compare in-page so the values never pass through secret redaction.
    const expectValue = async (id: string, expected: string) => {
      const res = await executeAct(lifecycle, {
        steps: [
          {
            op: "eval",
            js: `({ verbatim: document.getElementById(${JSON.stringify(id)}).value === ${JSON.stringify(expected)} })`,
          },
        ],
        return: "none",
      });
      expect(res.text).toContain('"verbatim":true');
    };

    const printableAscii = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join("");
    const values = [
      process.env.RAWCDP_E2E_EMAIL ?? "a.user-name01+tag@example.com",
      `!@#$%^&*()-_=+[]{}|;:'",.<>/?~`,
      printableAscii,
      "Pä$$.wörd-日本語-🔐.end",
    ];
    const secretFile = join(secretDir, "verbatim.txt");
    for (const value of values) {
      for (const keystrokes of [true, false]) {
        const typed = await executeAct(lifecycle, {
          steps: [{ op: "type", target: { css: "#verbatim" }, text: value, keystrokes }],
          return: "none",
        });
        expect(typed.isError).toBeUndefined();
        await expectValue("verbatim", value);
      }
      mkdirSync(secretDir, { recursive: true });
      writeFileSync(secretFile, `${value}\n`, { mode: 0o600 });
      // undefined = the type_secret default (keystrokes)
      for (const keystrokes of [undefined, false]) {
        const typed = await executeAct(lifecycle, {
          steps: [
            { op: "type_secret", target: { css: "#verbatim-pw" }, secret_file: secretFile, keystrokes },
          ],
          return: "none",
        });
        expect(typed.isError).toBeUndefined();
        await expectValue("verbatim-pw", value);
      }
    }

    for (const keystrokes of [true, false]) {
      await executeAct(lifecycle, {
        steps: [
          { op: "type", target: { css: "#verbatim-area" }, text: "a.b\tc\r\nd-e\nf", keystrokes },
        ],
        return: "none",
      });
      await expectValue("verbatim-area", "a.b\tc\nd-e\nf");
    }
  }, 60_000);

  test("occlusion retry clears transient overlay, persistent modal names blocker + actionable dialog ref, and CLI exits non-zero on error", async () => {
    const recoveryUrl = `http://127.0.0.1:${mainSrv.port}/recovery`;
    await executeAct(lifecycle, { steps: [{ op: "goto", url: recoveryUrl }], return: "none" });

    // 1. Transient overlay disappears in ~100ms -> actionability retries once and succeeds!
    const transient = await executeAct(lifecycle, {
      steps: [
        {
          op: "eval",
          js: `(() => {
            const ov = document.getElementById("transient-overlay");
            ov.style.display = "block";
            setTimeout(() => { ov.style.display = "none"; }, 90);
          })()`,
        },
        { op: "click", target: "#transient-target" },
      ],
      return: "diff",
    });
    expect(transient.isError).toBeUndefined();
    expect(transient.text).toContain("Transient Clicked");

    // 2. Persistent modal backdrop blocks #modal-covered-btn -> reports blocker + topmost dialog actionable @eN ref!
    await executeAct(lifecycle, {
      steps: [
        {
          op: "eval",
          js: `(() => {
            document.getElementById("modal-backdrop").style.display = "block";
            document.getElementById("blocking-dialog").style.display = "block";
          })()`,
        },
      ],
      return: "none",
    });

    const occluded = await executeAct(lifecycle, {
      steps: [{ op: "click", target: "#modal-covered-btn" }],
      return: "diff",
    });
    expect(occluded.isError).toBe(true);
    expect(occluded.text).toContain("occluded");
    expect(occluded.text).toContain("modal-backdrop");
    expect(occluded.text).toContain("Cookie Consent");
    expect(occluded.text).toContain("Dismiss Cookies");

    // Extract the advertised @eN ref for "Dismiss Cookies" and dismiss in 1 step!
    const dismissRef = occluded.text.match(/(@e\d+)\s+button\s+"Dismiss Cookies"/)?.[1];
    expect(dismissRef).toBeTruthy();

    // Also verify real CLI subprocess exits non-zero when clicking an occluded button!
    const cliFail = spawn(
      process.execPath,
      [
        join(import.meta.dir, "..", "src", "main.ts"),
        "click",
        "#modal-covered-btn",
        "--host",
        "127.0.0.1",
        "--port",
        String(httpServer.port),
        "--token",
        token,
        "--no-auto-daemon",
      ],
      { stdio: ["ignore", "pipe", "pipe"] }
    );
    let cliOut = "";
    cliFail.stdout.on("data", (d: Buffer) => {
      cliOut += d.toString("utf8");
    });
    const cliFailCode = await new Promise<number | null>((r) => cliFail.once("exit", r));
    expect(cliFailCode).toBe(1);
    expect(cliOut).toContain("occluded");

    // Dismiss the blocking dialog directly using the advertised @eN ref, then click the target!
    const dismissedAndClicked = await executeAct(lifecycle, {
      steps: [
        { op: "click", target: dismissRef! },
        { op: "click", target: "#modal-covered-btn" },
      ],
      return: "diff",
    });
    expect(dismissedAndClicked.isError).toBeUndefined();
    expect(dismissedAndClicked.text).toContain("Uncovered Clicked");
  }, 20_000);

  test("detached @eN ref auto-re-resolves on DOM replacement and reports stale ref when truly removed", async () => {
    const recoveryUrl = `http://127.0.0.1:${mainSrv.port}/recovery`;
    await executeAct(lifecycle, { steps: [{ op: "goto", url: recoveryUrl }], return: "digest" });

    const insp = await executeInspect(lifecycle, { view: "digest" });
    const dynRef = insp.text.match(/(@e\d+)\s+button\s+"Dynamic Action"/)?.[1];
    const vanishRef = insp.text.match(/(@e\d+)\s+button\s+"Vanishing Action"/)?.[1];
    expect(dynRef).toBeTruthy();
    expect(vanishRef).toBeTruthy();

    // Replace #dynamic-btn with a brand-new button at a different DOM path (old #dynamic-btn detached!)
    await executeAct(lifecycle, {
      steps: [
        {
          op: "eval",
          js: `(() => {
            const z = document.getElementById("rerender-zone");
            z.innerHTML = '<div><span>Spacer</span><button class="rebuilt" onclick="this.textContent=\\'Rebuilt Clicked\\'">Dynamic Action</button></div>';
          })()`,
        },
      ],
      return: "none",
    });

    // Clicking the old @eN ref should automatically re-resolve by role/name and click the rebuilt button!
    const recovered = await executeAct(lifecycle, {
      steps: [{ op: "click", target: dynRef! }],
      return: "diff",
    });
    expect(recovered.isError).toBeUndefined();
    expect(recovered.text).toContain("Rebuilt Clicked");

    // Re-inspect to get fresh ref for Vanishing Action, then remove it completely
    const insp2 = await executeInspect(lifecycle, { view: "digest" });
    const vanishRef2 = insp2.text.match(/(@e\d+)\s+button\s+"Vanishing Action"/)?.[1];
    expect(vanishRef2).toBeTruthy();

    await executeAct(lifecycle, {
      steps: [{ op: "eval", js: `document.getElementById("vanishing-btn")?.remove()` }],
      return: "none",
    });

    const staleRes = await executeAct(lifecycle, {
      steps: [{ op: "click", target: vanishRef2! }],
      return: "diff",
    });
    expect(staleRes.isError).toBe(true);
    expect(staleRes.text).toContain("Stale ref");
    expect(staleRes.text).toContain("browser_inspect");
  }, 20_000);

  test("disabled control waits for async enablement, reports validation hints when stuck, and preserves batch progress", async () => {
    const recoveryUrl = `http://127.0.0.1:${mainSrv.port}/recovery`;
    await executeAct(lifecycle, { steps: [{ op: "goto", url: recoveryUrl }], return: "none" });

    // 1. Async enablement: typing enables #async-submit after 220ms -> batch succeeds!
    const enabledRes = await executeAct(lifecycle, {
      steps: [
        { op: "type", target: "#async-email", text: "alice@example.com" },
        { op: "click", target: "#async-submit" },
        { op: "eval", js: `document.getElementById("async-status").textContent` },
      ],
      return: "none",
    });
    expect(enabledRes.isError).toBeUndefined();
    expect(enabledRes.text).toContain("Async Submitted");

    // 2. Partial batch failure: step 1 succeeds, step 2 hits persistently disabled button, step 3 skipped!
    const partialRes = await executeAct(lifecycle, {
      steps: [
        { op: "click", target: "#step-counter" },
        { op: "click", target: "#stuck-submit" },
        { op: "click", target: "#step-counter" },
      ],
      return: "diff",
    });
    expect(partialRes.isError).toBe(true);
    expect(partialRes.text).toContain("PARTIAL [1/3 succeeded; failed at step 2/3");
    expect(partialRes.text).toContain("Completed steps (do NOT re-run):");
    expect(partialRes.text).toContain("1. click css(#step-counter)");
    expect(partialRes.text).toContain("ERROR [step 2/3]:");
    expect(partialRes.text).toContain("Element is disabled");
    expect(partialRes.text).toContain("Work email is required");
    expect(partialRes.text).toContain("Skipped steps: 3 (1 remaining). Resume from step 2.");
  }, 20_000);
});
