#!/usr/bin/env bun
import { writeFileSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";

const PRODUCT = "rawcdp";
const OUT_DIR = resolve(import.meta.dir, "charts");
const CHROME = process.env.CHROME_BIN || "/usr/bin/google-chrome-stable";

mkdirSync(OUT_DIR, { recursive: true });

const BASE_CSS = `
  @import url('https://fonts.googleapis.com/css2?family=Inter:wght@600;700;800;900&family=JetBrains+Mono:wght@600;700;800&display=swap');
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 1600px;
    height: 900px;
    background: #09090B;
    color: #FAFAFA;
    font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Noto Sans', sans-serif;
    overflow: hidden;
    -webkit-font-smoothing: antialiased;
  }
  .mono {
    font-family: 'JetBrains Mono', 'DejaVu Sans Mono', monospace;
    font-variant-numeric: tabular-nums;
  }
  .frame {
    width: 1600px;
    height: 900px;
    padding: 54px 68px 42px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
  }
  .top {
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
  h1 {
    font-size: 52px;
    font-weight: 900;
    letter-spacing: -0.03em;
    color: #FAFAFA;
    line-height: 1.05;
  }
  .pill-tag {
    font-family: 'JetBrains Mono', monospace;
    font-size: 20px;
    font-weight: 700;
    color: #3DDC97;
    background: rgba(61, 220, 151, 0.12);
    border: 1px solid rgba(61, 220, 151, 0.4);
    padding: 12px 22px;
    border-radius: 12px;
    white-space: nowrap;
  }
  .foot {
    display: flex;
    justify-content: space-between;
    align-items: center;
    font-size: 16px;
    color: #71717A;
    border-top: 1px solid #1E1E22;
    padding-top: 16px;
  }
  .mint { color: #3DDC97 !important; }
  .red { color: #F87171 !important; }
  .amber { color: #FBBF24 !important; }
`;

function wrap(body: string, css = ""): string {
  return `<!doctype html><html><head><meta charset="utf-8"><style>${BASE_CSS}${css}</style></head><body>${body}</body></html>`;
}

// =============================================================================
// 01: WIKIPEDIA SNAPSHOT — MASSIVE BARS, MINIMAL TEXT (HERO IMAGE)
// =============================================================================
const c1 = wrap(`
<div class="frame">
  <div class="top">
    <h1>Wikipedia Snapshot <span style="color:#71717A;font-weight:700">· Chrome 158</span></h1>
    <div class="pill-tag">84× smaller · 50× faster</div>
  </div>

  <div class="chart">
    <div class="row win">
      <div class="name mint">${PRODUCT}</div>
      <div class="track">
        <div class="bar mint-bar" style="width: 2.2%"></div>
        <div class="inline-val mint mono">1.5K tok <span class="dim">(6 KB)</span></div>
      </div>
      <div class="spd mint mono">17 ms</div>
    </div>

    <div class="row">
      <div class="name">agent-browser</div>
      <div class="track">
        <div class="bar" style="width: 23%"></div>
        <div class="inline-val mono">28.6K tok</div>
      </div>
      <div class="spd mono">811 ms</div>
    </div>

    <div class="row">
      <div class="name">chrome-devtools</div>
      <div class="track">
        <div class="bar warn-bar" style="width: 93%; display:flex; align-items:center; justify-content:flex-end; padding-right:24px"><span class="inbar-val mono">117.1K tok</span></div>
      </div>
      <div class="spd mono">865 ms</div>
    </div>

    <div class="row">
      <div class="name">@playwright/mcp</div>
      <div class="track">
        <div class="bar bad-bar" style="width: 100%; display:flex; align-items:center; justify-content:flex-end; padding-right:24px"><span class="inbar-val mono">126.0K tok</span></div>
      </div>
      <div class="spd mono">553 ms</div>
    </div>
  </div>

  <div class="foot">
    <div>en.wikipedia.org/wiki/Rust_(programming_language) · Warm median (3 runs) · Lower is better</div>
    <div class="mono mint">github.com/ayushneekhar/rawcdp</div>
  </div>
</div>
`, `
  .chart {
    display: flex;
    flex-direction: column;
    gap: 32px;
    flex: 1;
    justify-content: center;
    margin: 24px 0;
  }
  .row {
    display: grid;
    grid-template-columns: 310px 1fr 195px;
    align-items: center;
    gap: 28px;
  }
  .name {
    font-size: 30px;
    font-weight: 800;
    color: #D4D4D8;
    letter-spacing: -0.02em;
  }
  .track {
    position: relative;
    height: 86px;
    background: #151519;
    border: 1px solid #25252B;
    border-radius: 16px;
    display: flex;
    align-items: center;
    overflow: hidden;
  }
  .win .track {
    border-color: rgba(61, 220, 151, 0.55);
    background: rgba(61, 220, 151, 0.06);
  }
  .bar {
    height: 100%;
    background: #4B4B57;
    border-radius: 14px;
  }
  .mint-bar { background: #3DDC97; }
  .warn-bar { background: #B45309; }
  .bad-bar { background: #991B1B; }
  .inline-val {
    margin-left: 22px;
    font-size: 32px;
    font-weight: 800;
    color: #FAFAFA;
    white-space: nowrap;
  }
  .inbar-val {
    font-size: 32px;
    font-weight: 800;
    color: #FAFAFA;
    white-space: nowrap;
  }
  .dim { font-size: 22px; color: #71717A; font-weight: 600; }
  .spd {
    text-align: right;
    font-size: 34px;
    font-weight: 800;
    color: #A1A1AA;
  }
`);

// =============================================================================
// 02: REAL WORKFLOWS — BIG VERTICAL COLUMN BARS + TURN BADGES
// =============================================================================
const c2 = wrap(`
<div class="frame">
  <div class="top">
    <h1>Real Agent Workflows <span style="color:#71717A;font-weight:700">· Context Tokens</span></h1>
    <div class="pill-tag">1 turn vs 4–8 turns · up to 55× less</div>
  </div>

  <div class="groups">
    <!-- Group 1: HN -->
    <div class="grp">
      <div class="g-title">Hacker News → "new"</div>
      <div class="cols">
        <div class="col">
          <div class="num mint mono">1.5K</div>
          <div class="turn mint-t">1 turn</div>
          <div class="vtrack"><div class="vbar mint-bar" style="height: 7%"></div></div>
          <div class="clbl mint">${PRODUCT}</div>
        </div>
        <div class="col">
          <div class="num mono">9.4K</div>
          <div class="turn">4t</div>
          <div class="vtrack"><div class="vbar" style="height: 39%"></div></div>
          <div class="clbl">agent-b</div>
        </div>
        <div class="col">
          <div class="num mono">13.9K</div>
          <div class="turn">4t</div>
          <div class="vtrack"><div class="vbar" style="height: 57%"></div></div>
          <div class="clbl">devtools</div>
        </div>
        <div class="col">
          <div class="num red mono">24.4K</div>
          <div class="turn">4t*</div>
          <div class="vtrack"><div class="vbar bad-bar" style="height: 100%"></div></div>
          <div class="clbl">pw-mcp</div>
        </div>
      </div>
    </div>

    <!-- Group 2: 3-Site Fanout -->
    <div class="grp">
      <div class="g-title">3-Site Scrape</div>
      <div class="cols">
        <div class="col">
          <div class="num mint mono">1.2K</div>
          <div class="turn mint-t">1 turn</div>
          <div class="vtrack"><div class="vbar mint-bar" style="height: 4%"></div></div>
          <div class="clbl mint">${PRODUCT}</div>
        </div>
        <div class="col">
          <div class="num mono">7.6K</div>
          <div class="turn">6t</div>
          <div class="vtrack"><div class="vbar" style="height: 14%"></div></div>
          <div class="clbl">agent-b</div>
        </div>
        <div class="col">
          <div class="num mono">26.8K</div>
          <div class="turn">6t</div>
          <div class="vtrack"><div class="vbar warn-bar" style="height: 42%"></div></div>
          <div class="clbl">devtools</div>
        </div>
        <div class="col">
          <div class="num red mono">64.8K</div>
          <div class="turn">6t</div>
          <div class="vtrack"><div class="vbar bad-bar" style="height: 100%"></div></div>
          <div class="clbl">pw-mcp</div>
        </div>
      </div>
    </div>

    <!-- Group 3: SPA Search + Cart -->
    <div class="grp">
      <div class="g-title">SPA Search + Cart</div>
      <div class="cols">
        <div class="col">
          <div class="num mint mono">276</div>
          <div class="turn mint-t">1 turn</div>
          <div class="vtrack"><div class="vbar mint-bar" style="height: 6%"></div></div>
          <div class="clbl mint">${PRODUCT}</div>
        </div>
        <div class="col">
          <div class="num mono">1.5K</div>
          <div class="turn">7t</div>
          <div class="vtrack"><div class="vbar" style="height: 29%"></div></div>
          <div class="clbl">agent-b</div>
        </div>
        <div class="col">
          <div class="num mono">3.2K</div>
          <div class="turn">7t</div>
          <div class="vtrack"><div class="vbar" style="height: 61%"></div></div>
          <div class="clbl">devtools</div>
        </div>
        <div class="col">
          <div class="num red mono">5.2K</div>
          <div class="turn">8t*</div>
          <div class="vtrack"><div class="vbar bad-bar" style="height: 100%"></div></div>
          <div class="clbl">pw-mcp</div>
        </div>
      </div>
    </div>
  </div>

  <div class="foot">
    <div>All 12 live workflow runs verified passing on Chrome 158 · *Playwright MCP offloads large snapshots to disk (.yml)</div>
    <div class="mono mint">rawcdp: 158 B inline +/- diff on click</div>
  </div>
</div>
`, `
  .groups {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 28px;
    flex: 1;
    margin: 28px 0 22px;
  }
  .grp {
    background: #121216;
    border: 1px solid #24242A;
    border-radius: 20px;
    padding: 26px 24px 22px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
  }
  .g-title {
    font-size: 28px;
    font-weight: 800;
    text-align: center;
    letter-spacing: -0.02em;
    margin-bottom: 18px;
  }
  .cols {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 14px;
    flex: 1;
    align-items: end;
  }
  .col {
    display: flex;
    flex-direction: column;
    align-items: center;
    height: 100%;
    justify-content: flex-end;
  }
  .num { font-size: 22px; font-weight: 800; color: #E4E4E7; margin-bottom: 6px; }
  .turn {
    font-family: 'JetBrains Mono', monospace;
    font-size: 14px;
    font-weight: 700;
    color: #A1A1AA;
    background: #222228;
    padding: 4px 8px;
    border-radius: 6px;
    margin-bottom: 12px;
  }
  .mint-t { background: #3DDC97; color: #051A11; }
  .vtrack {
    width: 100%;
    height: 350px;
    background: #19191F;
    border-radius: 12px;
    display: flex;
    align-items: flex-end;
    overflow: hidden;
  }
  .vbar { width: 100%; background: #4B4B57; border-radius: 10px 10px 0 0; }
  .mint-bar { background: #3DDC97; }
  .warn-bar { background: #B45309; }
  .bad-bar { background: #991B1B; }
  .clbl {
    margin-top: 12px;
    font-size: 16px;
    font-weight: 700;
    color: #A1A1AA;
    white-space: nowrap;
  }
`);

// =============================================================================
// 03: IDLE RAM (5 AGENTS) + MCP SCHEMA TAX — TWO GIANT HALF-SCREEN CHARTS
// =============================================================================
const c3 = wrap(`
<div class="frame">
  <div class="top">
    <h1>RAM &amp; Schema Overhead <span style="color:#71717A;font-weight:700">· Always-On Tax</span></h1>
    <div class="pill-tag">26× less RAM · -90% schema</div>
  </div>

  <div class="split">
    <div class="panel">
      <div class="ptitle">Idle RAM · 5 Agents <span class="unit">(PSS MB)</span></div>
      <div class="pchart">
        <div class="prow">
          <div class="phead"><span class="mint">${PRODUCT} (HTTP)</span><span class="mint mono pval">14.4 MB</span></div>
          <div class="ptrack win-t"><div class="pbar mint-bar" style="width: 4%"></div></div>
        </div>
        <div class="prow">
          <div class="phead"><span>${PRODUCT} (5 shims)</span><span class="mono pval">58.8 MB</span></div>
          <div class="ptrack"><div class="pbar mint-dim" style="width: 16%"></div></div>
        </div>
        <div class="prow">
          <div class="phead"><span>chrome-devtools-mcp</span><span class="mono pval">226.2 MB</span></div>
          <div class="ptrack"><div class="pbar warn-bar" style="width: 60%"></div></div>
        </div>
        <div class="prow">
          <div class="phead"><span>@playwright/mcp</span><span class="red mono pval">378.7 MB</span></div>
          <div class="ptrack"><div class="pbar bad-bar" style="width: 100%"></div></div>
        </div>
      </div>
    </div>

    <div class="panel">
      <div class="ptitle">Upfront MCP Schema <span class="unit">(tokens)</span></div>
      <div class="pchart">
        <div class="prow">
          <div class="phead"><span class="mint">${PRODUCT} (5 tools)</span><span class="mint mono pval">827 tok</span></div>
          <div class="ptrack win-t"><div class="pbar mint-bar" style="width: 10%"></div></div>
        </div>
        <div class="prow">
          <div class="phead"><span>agent-browser (skill*)</span><span class="mono pval">5,110 tok</span></div>
          <div class="ptrack"><div class="pbar" style="width: 61%"></div></div>
        </div>
        <div class="prow">
          <div class="phead"><span>@playwright/mcp (25)</span><span class="mono pval">5,460 tok</span></div>
          <div class="ptrack"><div class="pbar warn-bar" style="width: 65%"></div></div>
        </div>
        <div class="prow">
          <div class="phead"><span>chrome-devtools (37)</span><span class="red mono pval">8,415 tok</span></div>
          <div class="ptrack"><div class="pbar bad-bar" style="width: 100%"></div></div>
        </div>
      </div>
    </div>
  </div>

  <div class="foot">
    <div>Linux /proc smaps_rollup PSS across 5 idle sessions · tools/list UTF-8 bytes / 4 · *CLI-only (core skill doc)</div>
    <div class="mono mint">1 shared daemon · 0 runtime deps</div>
  </div>
</div>
`, `
  .split {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 32px;
    flex: 1;
    margin: 28px 0 22px;
  }
  .panel {
    background: #121216;
    border: 1px solid #24242A;
    border-radius: 20px;
    padding: 32px 34px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
  }
  .ptitle { font-size: 32px; font-weight: 800; letter-spacing: -0.02em; margin-bottom: 18px; }
  .unit { font-size: 20px; font-weight: 600; color: #71717A; }
  .pchart { display: flex; flex-direction: column; gap: 26px; flex: 1; justify-content: center; }
  .phead {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    font-size: 23px;
    font-weight: 700;
    color: #E4E4E7;
    margin-bottom: 10px;
  }
  .pval { font-size: 28px; font-weight: 800; }
  .ptrack {
    height: 46px;
    background: #1B1B21;
    border-radius: 12px;
    overflow: hidden;
  }
  .win-t { border: 1px solid rgba(61, 220, 151, 0.45); }
  .pbar { height: 100%; background: #4B4B57; border-radius: 10px; }
  .mint-bar { background: #3DDC97; }
  .mint-dim { background: #1E7A55; }
  .warn-bar { background: #B45309; }
  .bad-bar { background: #991B1B; }
`);

// =============================================================================
// 04: STEALTH & FOOTPRINT — BIG, BOLD, ZERO CLUTTER
// =============================================================================
const c4 = wrap(`
<div class="frame">
  <div class="top">
    <h1>Stealth &amp; Footprint <span style="color:#71717A;font-weight:700">· Live Probe</span></h1>
    <div class="pill-tag">0.38 MB · 0 runtime deps</div>
  </div>

  <table class="tbl">
    <thead>
      <tr>
        <th style="width: 30%">Check</th>
        <th class="win-h" style="width: 22%">${PRODUCT}</th>
        <th style="width: 16%">playwright</th>
        <th style="width: 16%">devtools</th>
        <th style="width: 16%">agent-browser</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td class="m">webdriver=false</td>
        <td class="win-c mint mono">✓ false</td>
        <td class="mono ok">✓ false</td>
        <td class="red mono">✗ true</td>
        <td class="red mono">✗ true</td>
      </tr>
      <tr>
        <td class="m">Clean Chrome UA</td>
        <td class="win-c mint mono">✓ Chrome/158</td>
        <td class="red mono">✗ Headless</td>
        <td class="red mono">✗ Headless</td>
        <td class="red mono">✗ Headless</td>
      </tr>
      <tr>
        <td class="m">Runtime.enable</td>
        <td class="win-c mint mono">✓ 0 (banned)</td>
        <td class="amber mono">Sent</td>
        <td class="amber mono">Sent</td>
        <td class="dim mono">CDP / PW</td>
      </tr>
      <tr>
        <td class="m">FD 3/4 Pipe (0 TCP)</td>
        <td class="win-c mint mono">✓ default</td>
        <td class="dim mono">Pipe / WS</td>
        <td class="dim mono">TCP / Pipe</td>
        <td class="dim mono">Socket</td>
      </tr>
      <tr>
        <td class="m">Batch + Fanout</td>
        <td class="win-c mint mono">✓ 1 turn</td>
        <td class="dim mono">1 op/turn</td>
        <td class="dim mono">1 op/turn</td>
        <td class="dim mono">1 CLI/turn</td>
      </tr>
      <tr>
        <td class="m">Package Size</td>
        <td class="win-c mint mono">0.38 MB</td>
        <td class="dim mono">18.5 MB</td>
        <td class="dim mono">11.0 MB</td>
        <td class="dim mono">25.2 MB</td>
      </tr>
    </tbody>
  </table>

  <div class="foot">
    <div>Works with Chrome, Chromium, Brave, Edge &amp; Helium · Linux &amp; macOS · Bun &amp; Node 22+ · MIT</div>
    <div class="mono mint">github.com/ayushneekhar/rawcdp</div>
  </div>
</div>
`, `
  .tbl {
    width: 100%;
    border-collapse: separate;
    border-spacing: 0;
    flex: 1;
    margin: 28px 0 22px;
    background: #121216;
    border: 1px solid #24242A;
    border-radius: 20px;
    overflow: hidden;
  }
  .tbl th, .tbl td {
    padding: 24px 26px;
    text-align: left;
    border-bottom: 1px solid #202026;
    font-size: 24px;
    font-weight: 700;
  }
  .tbl tr:last-child td { border-bottom: none; }
  .tbl th {
    background: #18181E;
    color: #A1A1AA;
    font-size: 21px;
  }
  .tbl th.win-h {
    background: rgba(61, 220, 151, 0.16);
    color: #3DDC97;
    font-family: 'JetBrains Mono', monospace;
    font-size: 24px;
  }
  .tbl td.win-c {
    background: rgba(61, 220, 151, 0.06);
    border-left: 1px solid rgba(61, 220, 151, 0.3);
    border-right: 1px solid rgba(61, 220, 151, 0.3);
  }
  .m { color: #FAFAFA; font-weight: 800; }
  .ok { color: #D4D4D8; }
  .dim { color: #8A8A93; font-weight: 600; }
`);

for (const [name, html] of [
  ["01-wikipedia", c1],
  ["02-workflows", c2],
  ["03-ram-schema", c3],
  ["04-stealth", c4],
] as const) {
  const hp = join("/tmp", `rawcdp-${name}.html`);
  const pp = join(OUT_DIR, `${name}.png`);
  writeFileSync(hp, html, "utf8");
  const p = Bun.spawnSync([
    CHROME,
    "--headless=new",
    "--disable-gpu",
    "--no-sandbox",
    "--hide-scrollbars",
    "--window-size=1600,900",
    "--force-device-scale-factor=2",
    "--virtual-time-budget=3000",
    `--screenshot=${pp}`,
    `file://${hp}`,
  ]);
  if (p.exitCode !== 0) {
    console.error("Render failed:", name, new TextDecoder().decode(p.stderr));
    process.exit(1);
  }
  console.log("Rendered:", pp);
}
