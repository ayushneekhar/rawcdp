import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { detectAllBrowsers } from "../src/browser-detect.ts";
import { BrowserLifecycle } from "../src/browser/lifecycle.ts";
import { resolveConfig } from "../src/config.ts";
import { executeAct, executeInspect } from "../src/page/actions.ts";
import type { TargetSpec } from "../src/page/resolver.ts";

const suite = detectAllBrowsers().length ? describe : describe.skip;

suite("Picker in a local frame, OOPIF or nested OOPIF", () => {
  let dir: string;
  let life: BrowserLifecycle;
  let host: ReturnType<typeof Bun.serve>;
  let picker: ReturnType<typeof Bun.serve>;
  const html = (body: string) => new Response(`<!doctype html><body>${body}</body>`, {
    headers: { "content-type": "text/html" },
  });

  beforeAll(async () => {
    process.env.RAWCDP_PASSWORD_STORE ??= "basic";
    dir = mkdtempSync(join(tmpdir(), "hp-frames-"));
    writeFileSync(join(dir, "sample.txt"), "frame upload");
    life = new BrowserLifecycle(resolveConfig({
      userDataDir: join(dir, "profile"), downloadDir: dir, mode: "headless",
      transport: "pipe", idleTimeoutSec: 0,
    }, false));
    picker = Bun.serve({
      hostname: "127.0.0.1", port: 0,
      fetch(req) {
        const path = new URL(req.url).pathname;
        if (path === "/nested") {
          return html(`<iframe width="500" height="200" src="http://127.0.0.1:${picker.port}/dynamic"></iframe>`);
        }
        return html(`
          <button role="tab">My Drive</button><button role="tab">Recent</button>
          <div role="gridcell">report.pdf</div>
          ${path === "/static" ? '<input hidden id="file" type="file" aria-label="Attachment">' : ""}
          <button id="browse">Browse</button>
          <script>
            function report(e) {
              top.postMessage(e.target.files[0].name + ':' + e.target.files[0].size, '*');
            }
            document.querySelector('#file')?.addEventListener('change', report);
            document.querySelector('#browse').onclick = e => {
              if (!e.isTrusted) return;
              const input = document.createElement('input');
              input.type = 'file';
              input.hidden = true;
              if (${path !== "/detached"}) document.body.append(input);
              input.onchange = report;
              input.click();
            };
          </script>`);
      },
    });
    host = Bun.serve({
      hostname: "127.0.0.1", port: 0,
      fetch() {
        return html(`
          <dialog open style="margin:60px"></dialog>
          <output></output>
          <script>onmessage = e => document.querySelector('output').textContent = e.data;</script>`);
      },
    });
    // Fresh Helium profiles may reload the first HTTP page during startup.
    // Let that navigation finish before mounting any of the test pickers.
    const result = await executeAct(life, {
      steps: [{ op: "goto", url: `http://127.0.0.1:${host.port}/` }], return: "none",
    });
    if (result.isError) throw new Error(result.text);
    const tab = await life.resolveTab();
    await new Promise<void>((resolve) => {
      const done = () => { clearTimeout(timer); off(); resolve(); };
      const off = tab.session.on("Page.loadEventFired", done);
      const timer = setTimeout(done, 4000);
    });
  }, 15000);

  afterAll(async () => {
    await life?.shutdown();
    host?.stop(true);
    picker?.stop(true);
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  async function mount(path: string) {
    const [kind, page] = path.split("/");
    const domain = kind === "local" ? "127.0.0.1" : "localhost";
    const tab = await life.resolveTab();
    await tab.isolated.evaluate(`new Promise(resolve => {
      document.querySelector("output").textContent = "";
      const frame = document.createElement("iframe");
      frame.width = 600;
      frame.height = 260;
      frame.onload = () => resolve(true);
      frame.src = "http://${domain}:${picker.port}/${page}";
      document.querySelector("dialog").replaceChildren(frame);
    })`);
  }

  async function upload(target: TargetSpec) {
    const result = await executeAct(life, {
      steps: [
        { op: "upload", target, files: [join(dir, "sample.txt")] },
        { op: "wait", text: "sample.txt:12", timeout_ms: 1500 },
      ], return: "none", settle_ms: 200,
    });
    if (result.isError) throw new Error(result.text);
    expect(life.cdpClient?.stats.runtimeEnableAttempts).toBe(0);
  }

  for (const kind of ["cross", "local"]) {
    test(`${kind} hidden file input exposes a stable ref and accepts direct uploads`, async () => {
      await mount(kind + "/static");
      const digest = (await executeInspect(life, {})).text;
      expect(digest).toContain("2 frame(s)");
      expect(digest).toMatch(/@f\d+e\d+ tab "My Drive"/);
      expect(digest).toMatch(/@f\d+e\d+ gridcell "report.pdf"/);
      expect((await life.resolveTab()).oopifs.size).toBe(kind === "cross" ? 1 : 0);
      const ref = digest.match(/(@f\d+e\d+) file "Attachment"/)?.[1];
      expect(ref).toBeDefined();
      expect((await executeInspect(life, {})).text).toContain(ref!);
      await upload(ref!);
    }, 15000);

    test(`${kind} CSS upload reaches a hidden input`, async () => {
      await mount(kind + "/static");
      await upload({ css: 'input[type="file"]' });
    }, 15000);

    test(`${kind} chooser works with a trusted Browse click`, async () => {
      await mount(kind + "/dynamic");
      await upload("Browse");
    }, 15000);
  }

  test("generic CSS falls back to the unique Browse trigger before an input exists", async () => {
    await mount("cross/dynamic");
    await upload({ css: 'input[type="file"]' });
  }, 15000);

  test("semantic locator handles a chooser from an unattached input", async () => {
    await mount("cross/detached");
    await upload({ role: "button", name: "Browse" });
  }, 15000);

  test("ambiguous frame selectors require a ref and detached refs cannot retarget", async () => {
    await mount("cross/static");
    const tab = await life.resolveTab();
    await tab.isolated.evaluate(`new Promise(resolve => {
      const sibling = document.querySelector("iframe").cloneNode();
      sibling.onload = () => resolve(true);
      document.querySelector("dialog").append(sibling);
    })`);
    const digest = (await executeInspect(life, {})).text;
    const refs = [...digest.matchAll(/(@f\d+e\d+) file "Attachment"/g)];
    expect(refs.length).toBe(2);
    await expect(upload({ css: "#file" })).rejects.toThrow("multiple frames");
    await upload(refs[1]![1]!);
    await mount("cross/static");
    await expect(upload(refs[1]![1]!)).rejects.toThrow("no longer attached");
    expect(await tab.isolated.evaluate('document.querySelector("output").textContent')).toBe("");
  }, 15000);

  test("CSS targets a trigger in an OOPIF without a preceding inspect", async () => {
    await mount("cross/dynamic");
    await upload({ css: "#browse" });
  }, 15000);

  test("nested OOPIF discovers refs and routes the chooser to the innermost session", async () => {
    await mount("cross/nested");
    const digest = (await executeInspect(life, {})).text;
    expect((await life.resolveTab()).oopifs.size).toBe(2);
    expect(digest).toContain("3 frame(s)");
    const ref = digest.match(/(@f\d+e\d+) button "Browse"/)?.[1];
    expect(ref).toBeDefined();
    await upload(ref!);
    const shot = await executeInspect(life, { view: "screenshot" });
    expect(shot.image?.dataBase64.length).toBeGreaterThan(500);
  }, 20000);

  test("top-level chooser can upload with no child frames", async () => {
    const tab = await life.resolveTab();
    await tab.isolated.evaluate(`(() => {
      document.querySelector("output").textContent = "";
      const browse = document.createElement("button");
      browse.textContent = "Browse";
      browse.onclick = () => {
        const input = document.createElement("input");
        input.type = "file";
        input.onchange = () => {
          document.querySelector("output").textContent = input.files[0].name + ':' + input.files[0].size;
        };
        input.click();
      };
      document.querySelector("dialog").replaceChildren(browse);
    })()`);
    await upload({ role: "button", name: "Browse" });
  }, 15000);
});
