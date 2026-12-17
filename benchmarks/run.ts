#!/usr/bin/env bun
/**
 * Reproducible 4-way benchmark: rawcdp vs @playwright/mcp vs chrome-devtools-mcp vs agent-browser
 * Runs all 4 tools on the exact same Chromium binary, isolated profiles, and identical pages.
 *
 * Usage:
 *   mkdir -p /tmp/rawcdp-bench && cd /tmp/rawcdp-bench
 *   bun add @playwright/mcp chrome-devtools-mcp agent-browser
 *   BENCH_DEPS=/tmp/rawcdp-bench bun run benchmarks/run.ts
 */
import { spawn } from "bun";
import { mkdtempSync, rmSync, readFileSync, readdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "..");
const DEPS = process.env.BENCH_DEPS || "/tmp/rawcdp-bench";
const CHROME = process.env.CHROME_BIN || "/usr/bin/google-chrome-stable";
const RAWCDP_BIN = join(ROOT, "dist", "main.js");
const PW_BIN = join(DEPS, "node_modules", ".bin", "playwright-mcp");
const CDT_BIN = join(DEPS, "node_modules", ".bin", "chrome-devtools-mcp");
const AB_BIN = join(DEPS, "node_modules", ".bin", "agent-browser");

function getPssKb(pid: number): number {
  try {
    const txt = readFileSync(`/proc/${pid}/smaps_rollup`, "utf8");
    const m = txt.match(/^Pss:\s+(\d+)\s+kB/m);
    return m ? Number(m[1]) : 0;
  } catch {
    return 0;
  }
}

function getTreePssMb(rootPids: number[]): number {
  const pids = new Set<number>(rootPids);
  try {
    const entries = readdirSync("/proc").filter((x) => /^\d+$/.test(x));
    const children = new Map<number, number[]>();
    for (const e of entries) {
      try {
        const stat = readFileSync(`/proc/${e}/stat`, "utf8");
        const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
        const ppid = Number(fields[1]);
        const pid = Number(e);
        if (!children.has(ppid)) children.set(ppid, []);
        children.get(ppid)!.push(pid);
      } catch {}
    }
    const q = [...rootPids];
    while (q.length) {
      const cur = q.shift()!;
      for (const ch of children.get(cur) ?? []) {
        if (!pids.has(ch)) { pids.add(ch); q.push(ch); }
      }
    }
  } catch {}
  let kb = 0;
  for (const p of pids) kb += getPssKb(p);
  return Math.round((kb / 1024) * 10) / 10;
}

class StdioMcp {
  proc: any;
  nextId = 1;
  buf = "";
  pending = new Map<number, any>();
  cwd: string;
  constructor(cmd: string[], cwd: string) {
    this.cwd = cwd;
    this.proc = spawn(cmd, { stdin: "pipe", stdout: "pipe", stderr: "pipe", cwd });
    this.readLoop();
  }
  private async readLoop() {
    const reader = this.proc.stdout.getReader();
    const dec = new TextDecoder();
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        this.buf += dec.decode(value, { stream: true });
        let i: number;
        while ((i = this.buf.indexOf("\n")) !== -1) {
          const line = this.buf.slice(0, i).trim();
          this.buf = this.buf.slice(i + 1);
          if (!line.startsWith("{")) continue;
          try {
            const m = JSON.parse(line);
            if (typeof m.id === "number" && this.pending.has(m.id)) {
              const p = this.pending.get(m.id);
              this.pending.delete(m.id);
              if (m.error) p.reject(new Error(JSON.stringify(m.error)));
              else p.resolve(m.result);
            }
          } catch {}
        }
      }
    } catch {}
  }
  req(method: string, params: any = {}, timeout = 45000): Promise<any> {
    const id = this.nextId++;
    this.proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { this.pending.delete(id); reject(new Error(`Timeout ${method}`)); }, timeout);
      this.pending.set(id, {
        resolve: (v: any) => { clearTimeout(t); resolve(v); },
        reject: (e: any) => { clearTimeout(t); reject(e); },
      });
    });
  }
  async init() {
    await this.req("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "bench", version: "1" } });
    this.proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized", params: {} }) + "\n");
  }
  async call(name: string, args: any = {}) {
    const r = await this.req("tools/call", { name, arguments: args });
    const txt: string = r?.content?.map((c: any) => c.text ?? "").join("\n") ?? "";
    const fileMatch = txt.match(/\[Snapshot\]\(([^)]+\.yml)\)/);
    let extraFileBytes = 0;
    let extraTurns = 0;
    let fileContent = "";
    if (fileMatch) {
      const fp = join(this.cwd, fileMatch[1]);
      if (existsSync(fp)) {
        fileContent = readFileSync(fp, "utf8");
        extraFileBytes = Buffer.byteLength(fileContent, "utf8");
        extraTurns = 1;
      }
    }
    return {
      text: txt,
      fullText: fileContent ? txt + "\n" + fileContent : txt,
      bytes: Buffer.byteLength(txt, "utf8") + extraFileBytes,
      turns: 1 + extraTurns,
    };
  }
  async close() {
    try { this.proc.kill("SIGTERM"); } catch {}
    await new Promise((r) => setTimeout(r, 150));
    try { this.proc.kill("SIGKILL"); } catch {}
  }
}

async function main() {
  const tmp = mkdtempSync(join(tmpdir(), "rawcdp-bench-"));
  const wikiUrl = "https://en.wikipedia.org/wiki/Rust_(programming_language)";
  const out: Record<string, any> = {
    meta: { date: new Date().toISOString(), chrome: (await Bun.$`${CHROME} --version`.text()).trim() },
    schemaTax: {},
    idleRamPssMb: {},
    wikiSnapshot: {},
  };
  try {
    for (const [name, cmd] of [
      ["rawcdp", ["bun", RAWCDP_BIN, "mcp", "--standalone", "--mode", "headless", "--browser", CHROME, "--user-data-dir", join(tmp, "rc")]],
      ["@playwright/mcp", ["node", PW_BIN, "--headless", "--isolated", "--executable-path", CHROME]],
      ["chrome-devtools-mcp", ["node", CDT_BIN, "--headless", "--isolated", "--no-usageStatistics", "--no-page-id-routing", "--executablePath", CHROME]],
    ] as const) {
      const c = new StdioMcp([...cmd], tmp);
      await c.init();
      const tl = await c.req("tools/list");
      const raw = JSON.stringify(tl.tools);
      out.schemaTax[name] = { tools: tl.tools.length, bytes: Buffer.byteLength(raw), approxTokens: Math.round(Buffer.byteLength(raw) / 4) };
      await c.close();
    }

    // Idle RAM for 5 concurrent sessions (Linux PSS)
    {
      const port = 19400 + Math.floor(Math.random() * 400);
      const token = "bench-tok-" + Date.now();
      const d = spawn(["bun", RAWCDP_BIN, "daemon", "--port", String(port), "--token", token, "--mode", "headless", "--browser", CHROME, "--user-data-dir", join(tmp, "d")], { stdout: "pipe", stderr: "pipe" });
      await new Promise((r) => setTimeout(r, 800));
      for (let i = 0; i < 5; i++) {
        await fetch(`http://127.0.0.1:${port}/mcp`, {
          method: "POST",
          headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${token}` },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: `s${i}`, version: "1" } } }),
        });
      }
      await new Promise((r) => setTimeout(r, 400));
      out.idleRamPssMb["rawcdp (shared HTTP)"] = getTreePssMb([d.pid]);
      d.kill("SIGTERM");
    }
    for (const [name, cmd] of [
      ["@playwright/mcp (5 stdio)", ["node", PW_BIN, "--headless", "--isolated", "--executable-path", CHROME]],
      ["chrome-devtools-mcp (5 stdio)", ["node", CDT_BIN, "--headless", "--isolated", "--no-usageStatistics", "--no-page-id-routing", "--executablePath", CHROME]],
    ] as const) {
      const cs: StdioMcp[] = [];
      for (let i = 0; i < 5; i++) { const c = new StdioMcp([...cmd], tmp); await c.init(); cs.push(c); }
      await new Promise((r) => setTimeout(r, 400));
      out.idleRamPssMb[name] = getTreePssMb(cs.map((c) => c.proc.pid));
      for (const c of cs) await c.close();
    }

    // Wikipedia snapshot (median of 3 warm runs)
    for (const [name, cmd, navCall, snapCall] of [
      ["rawcdp", ["bun", RAWCDP_BIN, "mcp", "--standalone", "--mode", "headless", "--browser", CHROME, "--user-data-dir", join(tmp, "w-rc")], () => ["browser_act", { steps: [{ op: "goto", url: wikiUrl }] }], () => ["browser_inspect", { view: "digest" }]],
      ["@playwright/mcp", ["node", PW_BIN, "--headless", "--isolated", "--executable-path", CHROME], () => ["browser_navigate", { url: wikiUrl }], () => ["browser_snapshot", {}]],
      ["chrome-devtools-mcp", ["node", CDT_BIN, "--headless", "--isolated", "--no-usageStatistics", "--no-page-id-routing", "--executablePath", CHROME], () => ["navigate_page", { type: "url", url: wikiUrl }], () => ["take_snapshot", {}]],
    ] as any[]) {
      const c = new StdioMcp(cmd, tmp);
      await c.init();
      const [nm, na] = navCall();
      await c.call(nm, na);
      const times: number[] = [];
      let bytes = 0;
      for (let i = 0; i < 3; i++) {
        const [sm, sa] = snapCall();
        const t0 = performance.now();
        const r = await c.call(sm, sa);
        times.push(Math.round((performance.now() - t0) * 10) / 10);
        bytes = r.bytes;
      }
      times.sort((a, b) => a - b);
      out.wikiSnapshot[name] = { medianMs: times[1], bytes, approxTokens: Math.round(bytes / 4) };
      await c.close();
    }

    // agent-browser wiki snapshot
    if (existsSync(AB_BIN)) {
      const sess = `rcb_${Date.now()}`;
      await Bun.$`${AB_BIN} --session ${sess} --executable-path ${CHROME} open ${wikiUrl}`.quiet();
      const times: number[] = [];
      let bytes = 0;
      for (let i = 0; i < 3; i++) {
        const t0 = performance.now();
        const txt = await Bun.$`${AB_BIN} --session ${sess} --executable-path ${CHROME} snapshot -i`.text();
        times.push(Math.round((performance.now() - t0) * 10) / 10);
        bytes = Buffer.byteLength(txt);
      }
      await Bun.$`${AB_BIN} --session ${sess} close`.quiet();
      times.sort((a, b) => a - b);
      out.wikiSnapshot["agent-browser"] = { medianMs: times[1], bytes, approxTokens: Math.round(bytes / 4) };
    }

    console.log(JSON.stringify(out, null, 2));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
    process.exit(0);
  }
}

main();
