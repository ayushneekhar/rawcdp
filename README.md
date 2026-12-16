# helium-pilot

**Ultra-fast, stealth raw-CDP browser daemon, Streamable HTTP / stdio MCP server, and CLI for AI agents.**
Zero Playwright. Zero `Runtime.enable`. Zero runtime npm dependencies.

Built in strict TypeScript for **Bun** (and compatible with **Node.js 22+**), `helium-pilot` drives **Helium**, **Google Chrome**, **Chromium**, **Brave**, or **Edge** directly over Chromium's `--remote-debugging-pipe` (FD 3/4 anonymous pipes — zero TCP port exposure) or WebSocket CDP attach mode.

---

## Why `helium-pilot`?

Traditional Playwright MCP servers burn hundreds of MB of permanent idle RAM across stdio processes, force 2× LLM turns via snapshot-to-disk `.yml` files, dump 4,500+ tokens of upfront tool schemas, and unconditionally call `Runtime.enable` (the #1 anti-bot CDP fingerprint).

`helium-pilot` collapses multi-step browser workflows into **1–2 turns** at **~20 MB idle RAM**:

| Metric (Measured Live on Helium 0.20 / Chromium 156) | Playwright / Flashwright MCP | `helium-pilot` | Improvement |
| :--- | :---: | :---: | :---: |
| **Idle Daemon RAM (5 concurrent agent sessions)** | `200.5 MB PSS` (5× Node procs) | **`20.4 MB PSS`** (1 shared Bun daemon) | **~10× lower idle RAM** |
| **Upfront MCP Tool Schema Tax** | 25 tools (`~4,540 tok`) | **5 tools (`~827 tok`)** | **-82% schema tokens** |
| **Browser Cold Wake (Pipe / GUI Wayland)** | Manual / unmanaged | **`288 ms`** (`197 ms` headless) | **Auto-wake on demand** |
| **Clean Shutdown (`Browser.close`)** | `pkill` (leaves `SingletonLock`) | **`41–89 ms` (`SingletonLock = false`)** | **Zero stale locks** |
| **Wikipedia Heavy DOM Snapshot (5,725 AX nodes)** | `228 ms`, `2,163 KB` raw AX tree | **`17.7 ms`** warm, **`5.9 KB`** (`~1,485 tok`) inline | **12.9× faster, 364× smaller** |
| **Post-Click Update** | Full `.yml` write + 2nd `read_file` turn | **149 B inline `+`/`-`/`~` diff** (`216 ms`, 0 extra turns) | **4.5×–30× smaller, 2× fewer turns** |
| **4-Step SPA Search + XHR JSON `pick` Batch** | 4–8 separate LLM turns | **`693 ms` in 1 single turn** | **4×–8× fewer turns** |
| **`block_assets: "media"` (Cold Wikipedia)** | `3,303 ms` (`436–478 KB`) | **`304 ms`** (`125 KB`, 30 reqs blocked in C++) | **~8.6× faster page loads** |
| **CDP Stealth (`Runtime.enable` / `webdriver`)** | Sends `Runtime.enable` unconditionally | **`0` calls, V8 trap `false`, `webdriver=false`** | **Zero CDP runtime leak** |

---

## Install & Quickstart

```bash
# Run directly with Bun or Node 22+
bunx helium-pilot doctor
# or install globally
npm install -g helium-pilot
```

### Three Ways to Use `helium-pilot`

1. **Shared Streamable HTTP MCP Daemon** *(best for multi-agent setups — 1 daemon serves unlimited parallel agents, each with its own isolated tab)*:
   ```bash
   helium-pilot daemon --port 9223
   # Auto-generates a 32-byte Bearer token at ~/.config/helium-pilot/token
   ```
2. **Zero-Config Stdio MCP** *(drop-in for Claude Code, Codex, Cursor, OpenCode, Claude Desktop)*:
   ```bash
   helium-pilot mcp
   ```
   > **Shared-daemon magic:** If a local `helium-pilot` daemon is already running (or auto-spawned via `--auto-daemon`, on by default), `helium-pilot mcp` acts as a thin transparent shim forwarding JSON-RPC to the single shared daemon so 5 parallel stdio clients share ONE warm daemon instead of burning 5× RAM. Pass `--standalone` for an isolated in-process server.
3. **Direct CLI (`helium-pilot` / `hp`)**:
   ```bash
   hp doctor
   hp goto https://example.com
   hp inspect --view text
   hp act '[{"op":"goto","url":"https://example.com"},{"op":"click","target":{"role":"link","name":"More"}}]'
   hp tabs fanout https://example.com https://iana.org --extract text --block-assets media
   hp session sleep
   ```

---

## MCP Client Configuration

### T3 Code / Streamable HTTP MCP Clients
Start the shared daemon (`helium-pilot daemon --port 9223` or install `examples/helium-pilot.service`) and configure:
```json
{
  "url": "http://127.0.0.1:9223/mcp",
  "headers": {
    "Authorization": "Bearer <contents of ~/.config/helium-pilot/token>"
  }
}
```

### Claude Code / Codex / Cursor / OpenCode / Claude Desktop (Stdio)
```json
{
  "mcpServers": {
    "helium-pilot": {
      "command": "npx",
      "args": ["-y", "helium-pilot", "mcp"]
    }
  }
}
```
*(Or use `"command": "bunx", "args": ["helium-pilot", "mcp"]` for fastest startup and lowest RAM.)*

---

## The 5 Lean MCP Tools (~827 Schema Tokens)

1. **`browser_act`** — Execute 1..N steps in a single turn (`goto`, `click`, `click_xy`, `drag`, `type`, `type_secret`, `press`, `select`, `hover`, `scroll`, `upload`, `wait`, `wait_net`, `wait_download`, `capture_net`, `extract`, `eval`, `back`, `forward`, `reload`, `screenshot`). Accepts snapshot refs (`@e3`, `@f1e2` for OOPIFs) **and** live semantic locators (`{ role, name, placeholder, text, css, label, index }`) resolved between batch steps. Returns inline `+`/`-`/`~` structural diffs, captured XHR JSON, dialogs, popups, and completed downloads.
2. **`browser_inspect`** — Inline compact `main`-scoped interactive digest (`@eN`), full-page mode, `find`, structured extraction (`text`, `markdown`, `table`, `links`, `webmcp`), or optional Set-of-Mark annotated `screenshot(annotate: true)` for `<canvas>` / map widgets.
3. **`browser_net`** — Query/project (`pick` dot/bracket paths like `items[0:10].{name, price}`) captured XHR/fetch JSON responses from the bounded ring buffer, or toggle C++ `Network.setBlockedURLs` (`block_assets: "none" | "media" | "strict"`).
4. **`browser_tabs`** — List, open, focus, close tabs, handle popups, and run **`fanout`** (parallel multi-URL scrapes across bounded worker tabs that auto-close cleanly).
5. **`browser_session`** — Lifecycle & diagnostics: `status` (daemon & browser PSS/RSS RAM, uptime, tabs, WebMCP tool count), `wake`, `sleep` (clean `Browser.close`), `handoff_gui`, `cookies` (redacted domain summary), `diagnostics`.

*(Optional Phase 3 Tier-0 `browser_fetch` tool can be enabled with `--enable-fetch` or used directly via `hp fetch <url>`.)*

---

## Architecture & Hardening Highlights

- **Hard `Runtime.enable` Ban:** Enforced at `CdpClient.send()` with `StealthViolationError` before any frame touches the wire. All JS evaluation runs via `Page.createIsolatedWorld` + `Runtime.evaluate({ contextId })` (cached per frame, invalidated on navigation).
- **Zero TCP Exposure (`--remote-debugging-pipe`):** Managed launches communicate over FD 3/4 `\0`-delimited anonymous pipes with `--disable-blink-features=AutomationControlled` (`navigator.webdriver === false`, genuine `Chrome/156` UA & `Sec-CH-UA`). Attach mode (`--cdp-url`) automatically marks external browsers `externalOwner = true` so idle sleep never kills a user's manual browser.
- **Universal Chromium Auto-Detection:** Automatically discovers **Helium** > **Google Chrome** > **Chromium** > **Brave** > **Edge** on Linux & macOS, applying Helium-specific flags (`--disable-features=InfiniteTabsFreezing`, optional `--disable-features=HeliumNoise`, `--enable-features=WebMCP`) and `--ozone-platform=wayland` on Wayland.
- **Playwright-Grade Actionability Gate:** Visibility poll → scroll into view → 2-rAF bounding-box stability (`≤2px`) → `elementsFromPoint()` occlusion check naming the exact blocking modal/overlay → jittered `Input.dispatchMouseEvent` / React-safe `Ctrl+A`+`Backspace` + `isTrusted: true` typing.
- **Cross-Origin OOPIFs, Open Shadow DOM & Dialog Safety:** Auto-attaches cross-origin iframes (`@fNeM`), pierces open Shadow DOM (`>>>`), runs `Emulation.setFocusEmulationEnabled`, and auto-handles `alert`/`confirm`/`beforeunload` dialogs without deadlocking CDP.
- **Sandboxed `type_secret` & Security Controls:** `O_NOFOLLOW` atomic FD open + canonical `realpath` allowlist (`/tmp`, `$XDG_RUNTIME_DIR`, `$HELIUM_PILOT_SECRET_DIRS`) + `0600`/`0400` owner check + tab-scoped redaction across turns; constant-time SHA-256 `timingSafeEqual` Bearer auth; `Origin` anti-DNS-rebinding check; `file://`/`chrome://` navigation block; `save_to` output path sandbox; policy-safe CAPTCHA/bot-wall detection returning `{ status: "needs_human" }` without ever bypassing challenges.

---

## Systemd User Service (Linux)

A portable template is included at [`examples/helium-pilot.service`](./examples/helium-pilot.service):

```bash
mkdir -p ~/.config/systemd/user
cp examples/helium-pilot.service ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now helium-pilot.service
```

---

## Development & Tests

```bash
bun install        # installs TypeScript devDependencies only (0 runtime deps)
bun run typecheck  # strict tsc --noEmit
bun run build      # builds dist/main.js, dist/index.js, and dist/*.d.ts
bun test           # runs all test files (unit + live isolated-profile E2E)
bun run test       # fast default: runs unit + mock-CDP tests (~50 ms, no browser launch)
bun run test:unit  # runs the 5 unit / mock-CDP test files (~50 ms)
bun run test:e2e   # runs tests/e2e-helium.test.ts against an isolated browser profile
bun run test:all   # runs both unit and live browser E2E suites
```

## License

MIT — see [LICENSE](./LICENSE).
