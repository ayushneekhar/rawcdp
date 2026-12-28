# rawcdp

[![M8ven Score](https://m8ven.ai/badge/mcp/ayushneekhar-rawcdp-epeffw?v=f4edbd9244badfb0d6384f29420ac81f)](https://m8ven.ai/mcp/ayushneekhar-rawcdp-epeffw?s=readme)

**Fast, stealth raw-CDP browser daemon, Streamable HTTP / stdio MCP server, and CLI for AI agents.**
Zero Playwright. Zero `Runtime.enable`. Zero runtime npm dependencies.

Built in strict TypeScript for **Bun** and **Node.js 22+**, `rawcdp` drives **Google Chrome**, **Chromium**, **Brave**, **Edge**, or **Helium** directly over Chromium's `--remote-debugging-pipe` (FD 3/4 anonymous pipes — zero open TCP debug ports) or WebSocket CDP attach mode.

![Wikipedia Snapshot Benchmark](./benchmarks/charts/01-wikipedia.png)

---

## Side-by-Side Benchmarks

All 4 tools tested on the exact same machine and **Google Chrome 158.0.8127.88** binary (headless, isolated profiles). Reproducible benchmark scripts and raw JSON results live in [`benchmarks/`](./benchmarks/).

### Core Metrics

| Metric | `rawcdp` | `agent-browser` `0.45.1` | `chrome-devtools-mcp` `1.16.0` | `@playwright/mcp` `0.0.87` |
| :--- | :---: | :---: | :---: | :---: |
| **Wikipedia Snapshot Size** (`Rust`) | **`1.5K tok` (`6.0 KB`)** | `28.6K tok` (`114 KB`) | `117.1K tok` (`468 KB`) | `126.0K tok` (`504 KB`) |
| **Wikipedia Snapshot Speed** (median) | **`17.4 ms`** | `811.4 ms` | `865.0 ms` | `552.6 ms` |
| **Idle RAM · 5 Agent Sessions** (PSS) | **`14.4 MB`** *(HTTP)* / `58.8 MB` *(shims)* | — *(CLI)* | `226.2 MB` | `378.7 MB` |
| **MCP Upfront Schema Tax** (`tools/list`) | **`5 tools` (`827 tok`)** | CLI-only *(`5,110 tok` skill)* | `37 tools` (`8,415 tok`) | `25 tools` (`5,460 tok`) |
| **`navigator.webdriver`** | **`false`** | `true` | `true` | `false` |
| **HeadlessChrome UA Leak** | **None (`Chrome/158`)** | Leaks `HeadlessChrome` | Leaks `HeadlessChrome` | Leaks `HeadlessChrome` |
| **`Runtime.enable` CDP calls** | **`0` (hard-banned)** | CDP / Playwright | Sent by Puppeteer | Sent by Playwright |
| **Package Size / Runtime Deps** | **`0.38 MB` · `0` deps** | `25.2 MB` bin | `11.0 MB` (Pptr) | `18.5 MB` (PW) |

### Real End-to-End Agent Workflows

![Real Agent Workflows Benchmark](./benchmarks/charts/02-workflows.png)

| Live Workflow (Chrome 158, all runs passing) | `rawcdp` | `agent-browser` | `chrome-devtools-mcp` | `@playwright/mcp` |
| :--- | :---: | :---: | :---: | :---: |
| **Hacker News → click `"new"`** | **`1 turn` · `1,494 tok`** | `4 turns` · `9,436 tok` | `4 turns` · `13,857 tok` | `4 turns*` · `24,413 tok` |
| **3-Site Research Scrape** (HN + 2 Wiki) | **`1 turn` · `0.84s` · `1,166 tok`** | `6 turns` · `1.20s` · `7,603 tok` | `6 turns` · `1.77s` · `26,786 tok` | `6 turns` · `1.48s` · `64,775 tok` |
| **120-Item SPA Search + XHR + Cart** | **`1 turn` · `276 tok`** | `7 turns` · `1,481 tok` | `7 turns` · `3,202 tok` | `8 turns*` · `5,228 tok` |
| **Single Click Update Payload** | **`158 B` inline `+/-` diff** | `4.9 KB` re-snapshot | `9.9 KB` re-snapshot | `.yml` file offload |

*\*`@playwright/mcp` offloads large snapshots to `.playwright-mcp/page-*.yml` on disk, adding an extra file-read turn.*

![RAM and Schema Benchmark](./benchmarks/charts/03-ram-schema.png)
![Stealth and Footprint Matrix](./benchmarks/charts/04-stealth.png)

---

## Install & Quickstart

Works directly from GitHub on **Node.js 22+** and **Bun** (zero build step, zero runtime deps):

```bash
# Install globally
npm install -g github:ayushneekhar/rawcdp
# or run directly
npx -y github:ayushneekhar/rawcdp doctor
# or with Bun
bunx github:ayushneekhar/rawcdp doctor
```

### Three Ways to Use `rawcdp`

1. **Shared Streamable HTTP MCP Daemon** *(best for multi-agent setups — 1 daemon serves unlimited parallel agents, each with its own isolated tab)*:
   ```bash
   rawcdp daemon --port 9223
   # Auto-generates a 32-byte Bearer token at ~/.config/rawcdp/token
   ```
2. **Zero-Config Stdio MCP** *(drop-in for Claude Code, Codex, Cursor, OpenCode, Claude Desktop)*:
   ```bash
   rawcdp mcp
   ```
   > **Shared-daemon forwarding:** If a local `rawcdp` daemon is already running (or auto-spawned via `--auto-daemon`, on by default), `rawcdp mcp` forwards JSON-RPC to the single shared daemon instead of spawning duplicate full servers. Pass `--standalone` for an isolated in-process server.
3. **Direct CLI**:
   ```bash
   rawcdp doctor
   rawcdp goto https://example.com
   rawcdp inspect --view text
   rawcdp act '[{"op":"goto","url":"https://example.com"},{"op":"click","target":{"role":"link","name":"More"}}]'
   rawcdp tabs fanout https://example.com https://iana.org --extract text --block-assets media
   rawcdp session sleep
   ```

---

## MCP Client Configuration

### Claude Code / Codex / Cursor / OpenCode / Claude Desktop (Stdio)
```json
{
  "mcpServers": {
    "rawcdp": {
      "command": "npx",
      "args": ["-y", "github:ayushneekhar/rawcdp", "mcp"]
    }
  }
}
```
*(Or `"command": "rawcdp", "args": ["mcp"]` if installed globally.)*

### Streamable HTTP MCP Clients
Start `rawcdp daemon --port 9223` (or install [`examples/rawcdp.service`](./examples/rawcdp.service)) and configure:
```json
{
  "url": "http://127.0.0.1:9223/mcp",
  "headers": {
    "Authorization": "Bearer <contents of ~/.config/rawcdp/token>"
  }
}
```

---

## The 5 Lean MCP Tools (~827 Schema Tokens)

1. **`browser_act`** — Execute 1..N steps in a single turn (`goto`, `click`, `click_xy`, `dblclick`, `dblclick_xy`, `drag`, `type`, `type_secret`, `press`, `select`, `hover`, `scroll`, `upload`, `wait`, `wait_net`, `wait_download`, `capture_net`, `extract`, `eval`, `back`, `forward`, `reload`, `screenshot`). Accepts snapshot refs (`@e3`, `@f1e2` for child frames) **and** live semantic locators (`{ role, name, placeholder, text, css, label, index }`) resolved between batch steps. Name matches prefer case-insensitive exact names, then whole words, then substrings. With `clear: false`, typing in a focused contenteditable preserves the current caret. Returns inline `+`/`-`/`~` structural diffs, captured XHR JSON, dialogs, popups, and completed downloads.
2. **`browser_inspect`** — Inline compact `main`-scoped interactive digest (`@eN`), full-page mode, `find`, structured extraction (`text`, `markdown`, `table`, `links`, `webmcp`), or Set-of-Mark annotated `screenshot(annotate: true)` for `<canvas>` / map widgets.
3. **`browser_net`** — Query/project (`pick` dot/bracket paths like `items[0:10].{name, price}`) captured XHR/fetch JSON responses from the bounded ring buffer, or toggle C++ `Network.setBlockedURLs` (`block_assets: "none" | "media" | "strict"`).
4. **`browser_tabs`** — List, open, focus, close tabs, handle popups, and run **`fanout`** (parallel multi-URL scrapes across bounded worker tabs that auto-close cleanly).
5. **`browser_session`** — Lifecycle & diagnostics: `status` (daemon & browser PSS/RSS RAM, uptime, tabs, WebMCP tool count), `wake`, `sleep` (clean `Browser.close` with zero stale `SingletonLock`), `handoff_gui`, `cookies` (redacted domain summary), `diagnostics`.

*(Optional Tier-0 `browser_fetch` tool can be enabled with `--enable-fetch` or used directly via `rawcdp fetch <url>`.)*

---

## Uploads in embedded file pickers

Use `browser_inspect` to find the file input or Browse button. Pass its ref to `upload` in the same tab. For example, a button inside a picker can be targeted with this step.

```json
{ "op": "upload", "target": "@f1e3", "files": ["/absolute/path/report.pdf"] }
```

A CSS target such as `{"css":"input[type=file]"}` searches the main document first, then child frames. Hidden inputs work directly. If the input is created on demand, target the button by ref, CSS, or name. The generic file selector can also use a single Browse, Choose File, or Select File button automatically. If several frames match, use the intended frame ref.

## Architecture & Hardening Highlights

- **Hard `Runtime.enable` Ban:** Enforced at `CdpClient.send()` with `StealthViolationError` before any frame touches the wire. All JS evaluation runs via `Page.createIsolatedWorld` + `Runtime.evaluate({ contextId })` (cached per frame, invalidated on navigation).
- **Zero TCP Exposure (`--remote-debugging-pipe`):** Managed launches talk over FD 3/4 `\0`-delimited anonymous pipes with `--disable-blink-features=AutomationControlled` (`navigator.webdriver === false`, clean `Chrome` UA). Attach mode (`--cdp-url`) automatically marks external browsers `externalOwner = true` so idle sleep never kills your manual browser.
- **Universal Chromium Auto-Detection:** Auto-discovers **Helium**, **Google Chrome**, **Chromium**, **Brave**, and **Edge** on Linux & macOS.
- **Playwright-Grade Actionability Gate:** Visibility poll → scroll into view → 2-rAF bounding-box stability (`≤2px`) → `elementsFromPoint()` occlusion check naming the exact blocking modal/overlay → jittered `Input.dispatchMouseEvent` / React-safe `Ctrl+A`+`Backspace` + `isTrusted: true` typing.
- **Cross-Origin OOPIFs, Open Shadow DOM & Dialog Safety:** Auto-attaches cross-origin iframes (`@fNeM`), pierces open Shadow DOM (`>>>`), runs `Emulation.setFocusEmulationEnabled`, and auto-handles `alert`/`confirm`/`beforeunload` dialogs without deadlocking CDP.
- **Sandboxed `type_secret` & Security Controls:** `O_NOFOLLOW` atomic FD open + canonical `realpath` allowlist (`/tmp`, `$XDG_RUNTIME_DIR`, `~/.t3/userdata/secrets/files`, `$RAWCDP_SECRET_DIRS`) + `0600`/`0400` owner check + tab-scoped redaction across turns; constant-time SHA-256 `timingSafeEqual` Bearer auth; `Origin` anti-DNS-rebinding check; `file://`/`chrome://` navigation block; `save_to` output path sandbox; policy-safe CAPTCHA/bot-wall detection returning `{ status: "needs_human" }`.

---

## Development & Tests

```bash
bun install        # TypeScript devDependencies only (0 runtime deps)
bun run typecheck  # strict tsc --noEmit
bun run build      # builds dist/main.js, dist/index.js, and dist/*.d.ts
bun run test       # unit + mock-CDP tests
bun run test:e2e   # live isolated-browser E2E tests
bun run test:all   # full suite
```

## License

MIT — see [LICENSE](./LICENSE).
