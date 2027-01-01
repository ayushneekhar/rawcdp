import { existsSync } from "node:fs";
import { platform } from "node:os";
import { detectAllBrowsers, detectBrowser } from "../browser-detect.ts";
import { BrowserLifecycle } from "../browser/lifecycle.ts";
import {
  hasGuiDisplay,
  readExistingToken,
  resolveConfig,
  type BrowserMode,
  type PilotConfig,
  type TransportMode,
} from "../config.ts";
import { PACKAGE_VERSION, startHttpDaemonServer } from "../mcp/http-server.ts";
import { ensureLocalDaemon, isDaemonReachable, runStdioMcp } from "../mcp/stdio-shim.ts";
import { dispatchToolCall } from "../mcp/tools.ts";
import type { ToolResult } from "../page/actions.ts";

interface ParsedArgs {
  command: string;
  positionals: string[];
  flags: Record<string, string | boolean>;
}

export function parseCliArgs(argv: string[]): ParsedArgs {
  const flags: Record<string, string | boolean> = {};
  const positionals: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i]!;
    if (tok === "--") {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (tok.startsWith("--")) {
      const eq = tok.indexOf("=");
      if (eq !== -1) {
        flags[tok.slice(2, eq)] = tok.slice(eq + 1);
      } else if (tok.startsWith("--no-")) {
        flags[tok.slice(5)] = false;
      } else {
        const key = tok.slice(2);
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith("-")) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else if (tok === "-h") {
      flags.help = true;
    } else if (tok === "-v" || tok === "-V") {
      flags.version = true;
    } else {
      positionals.push(tok);
    }
  }

  const command = positionals[0] ?? "";
  return { command, positionals: positionals.slice(1), flags };
}

function strFlag(flags: Record<string, string | boolean>, name: string): string | undefined {
  const v = flags[name];
  return typeof v === "string" ? v : undefined;
}

function numFlag(flags: Record<string, string | boolean>, name: string): number | undefined {
  const v = strFlag(flags, name);
  if (v === undefined) return undefined;
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? n : undefined;
}

function boolFlag(flags: Record<string, string | boolean>, name: string): boolean | undefined {
  const v = flags[name];
  if (typeof v === "boolean") return v;
  if (typeof v === "string") return v === "true" || v === "1";
  return undefined;
}

function configOverridesFromFlags(flags: Record<string, string | boolean>): Partial<PilotConfig> {
  const ov: Partial<PilotConfig> = {};
  const host = strFlag(flags, "host");
  if (host) ov.host = host;
  const port = numFlag(flags, "port");
  if (port !== undefined) ov.port = port;
  const allowRemote = boolFlag(flags, "allow-remote");
  if (allowRemote !== undefined) ov.allowRemote = allowRemote;
  const token = strFlag(flags, "token");
  if (token) ov.token = token;
  const tokenFile = strFlag(flags, "token-file");
  if (tokenFile) ov.tokenFile = tokenFile;
  const browser = strFlag(flags, "browser");
  if (browser) ov.browser = browser;
  const userDataDir = strFlag(flags, "user-data-dir");
  if (userDataDir) ov.userDataDir = userDataDir;
  const cdpUrl = strFlag(flags, "cdp-url");
  if (cdpUrl) ov.cdpUrl = cdpUrl;
  const attachPort = numFlag(flags, "attach-port");
  if (attachPort !== undefined) ov.attachPort = attachPort;
  const mode = strFlag(flags, "mode");
  if (mode === "gui" || mode === "headless") ov.mode = mode as BrowserMode;
  const transport = strFlag(flags, "transport");
  if (transport === "pipe" || transport === "ws") ov.transport = transport as TransportMode;
  const wsPort = numFlag(flags, "ws-port");
  if (wsPort !== undefined) ov.wsPort = wsPort;
  const idleTimeout = numFlag(flags, "idle-timeout");
  if (idleTimeout !== undefined) ov.idleTimeoutSec = idleTimeout;
  const maxTabs = numFlag(flags, "max-tabs");
  if (maxTabs !== undefined) ov.maxTabs = maxTabs;
  const downloadDir = strFlag(flags, "download-dir");
  if (downloadDir) ov.downloadDir = downloadDir;
  const disableNoise = boolFlag(flags, "disable-helium-noise");
  if (disableNoise !== undefined) ov.disableHeliumNoise = disableNoise;
  const enableFetch = boolFlag(flags, "enable-fetch");
  if (enableFetch !== undefined) ov.enableFetchTool = enableFetch;
  const autoDaemon = boolFlag(flags, "auto-daemon");
  if (autoDaemon !== undefined) ov.autoDaemon = autoDaemon;
  return ov;
}

const HELP_TEXT = `rawcdp v${PACKAGE_VERSION}
Fast, stealth raw-CDP browser daemon, MCP server, and CLI (zero Playwright, zero Runtime.enable).

USAGE:
  rawcdp daemon [options]       Run shared Streamable HTTP MCP daemon (default 127.0.0.1:9223)
  rawcdp mcp [options]          Stdio MCP server (auto-forwards to shared daemon if running)
  rawcdp act '<steps-json>'     Execute compound multi-step browser actions
  rawcdp goto <url>             Shortcut: navigate & return compact digest
  rawcdp click <target>         Shortcut: click @eN or CSS/text target & return diff
  rawcdp type <target> <text>   Shortcut: type into target & return diff
  rawcdp inspect [options]      Inspect tab (--view digest|find|text|markdown|table|links|webmcp|screenshot)
  rawcdp net <list|get|clear|block>  Inspect captured XHR/fetch JSON or set --mode none|media|strict
  rawcdp tabs <list|open|focus|close|fanout>  Manage tabs or parallel multi-URL fanout
  rawcdp session <status|wake|sleep|handoff|handoff_remote|cookies|diagnostics>
  rawcdp handoff <start|list|complete>  Manage remote interactive browser handoff sessions
  rawcdp fetch <url> [--pick ...]  Tier-0 zero-browser HTTP fetch using profile cookies
  rawcdp doctor                 Inspect runtime, detected browsers, display & daemon health

GLOBAL OPTIONS:
  --port <port>               Daemon HTTP port (default: 9223, env: RAWCDP_PORT)
  --host <host>               Bind address (default: 127.0.0.1, env: RAWCDP_HOST)
  --token <token>             Bearer auth token (default: auto-generated in ~/.config/rawcdp/token)
  --browser <path|auto>       Browser executable path or "auto" (Helium > Chrome > Chromium > Brave > Edge)
  --user-data-dir <dir>       Chromium profile directory (env: RAWCDP_USER_DATA_DIR)
  --cdp-url <url>             Attach to an existing browser CDP URL (marks externally owned)
  --mode <gui|headless>       Browser launch mode (auto-selects gui if display present)
  --transport <pipe|ws>       CDP transport for managed launches (default: pipe / FD 3&4, zero TCP port)
  --idle-timeout <sec>        Auto-sleep Browser.close timeout in seconds (default: 180; 0 disables)
  --no-auto-daemon            Disable automatic daemon spawning for mcp/CLI commands
  --standalone                Run stdio MCP in-process without connecting to shared daemon
  --enable-fetch              Expose optional Tier-0 browser_fetch tool in MCP tools/list
  --disable-helium-noise      Pass --disable-features=HeliumNoise when launching Helium
`;

export function normalizeToolResult(raw: unknown): ToolResult {
  if (!raw || typeof raw !== "object") {
    return { text: String(raw ?? "Empty response from daemon"), isError: true };
  }
  const obj = raw as Record<string, unknown>;
  const text =
    typeof obj.text === "string"
      ? obj.text
      : typeof obj.error === "string"
        ? `ERROR: ${obj.error}`
        : JSON.stringify(obj);
  const isError =
    obj.isError === true ||
    obj.is_error === true ||
    obj.ok === false ||
    (typeof obj.error === "string" && obj.error.length > 0) ||
    /^ERROR(?:\s+\[step \d+\/\d+\])?:/.test(text);
  const image =
    obj.image && typeof obj.image === "object"
      ? (obj.image as ToolResult["image"])
      : undefined;
  return isError ? { text, image, isError: true } : { text, image };
}

async function callDaemonOrLocal(
  config: PilotConfig,
  toolName: string,
  args: Record<string, unknown>,
  standalone = false
): Promise<ToolResult> {
  if (!standalone) {
    const up = await ensureLocalDaemon(config);
    if (up) {
      const token = readExistingToken(config.tokenFile, config.token) ?? "";
      const headers: Record<string, string> = { "content-type": "application/json" };
      if (token) headers.authorization = `Bearer ${token}`;
      const resp = await fetch(`http://${config.host}:${config.port}/api/tool`, {
        method: "POST",
        headers,
        body: JSON.stringify({ name: toolName, arguments: args }),
      });
      if (!resp.ok) {
        const errText = await resp.text();
        return { text: `Daemon HTTP ${resp.status}: ${errText}`, isError: true };
      }
      let parsed: unknown;
      try {
        parsed = await resp.json();
      } catch {
        return { text: `Daemon returned invalid JSON (HTTP ${resp.status})`, isError: true };
      }
      return normalizeToolResult(parsed);
    }
  }

  const lifecycle = new BrowserLifecycle(config);
  try {
    return normalizeToolResult(await dispatchToolCall(lifecycle, toolName, args));
  } finally {
    await lifecycle.shutdown();
  }
}

async function callDaemonHandoff(
  config: PilotConfig,
  method: "GET" | "POST",
  path: string,
  body?: Record<string, unknown>
): Promise<ToolResult> {
  const up = await ensureLocalDaemon(config);
  if (!up) {
    return {
      text: `ERROR: Could not reach rawcdp daemon at http://${config.host}:${config.port}. Start it with "rawcdp daemon".`,
      isError: true,
    };
  }
  const token = readExistingToken(config.tokenFile, config.token) ?? "";
  const headers: Record<string, string> = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers["content-type"] = "application/json";

  const resp = await fetch(`http://${config.host}:${config.port}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await resp.text();
  if (!resp.ok) {
    return { text: `Daemon HTTP ${resp.status}: ${text}`, isError: true };
  }
  try {
    return { text: JSON.stringify(JSON.parse(text), null, 2) };
  } catch {
    return { text };
  }
}

async function runDaemonCommand(config: PilotConfig): Promise<void> {
  const lifecycle = new BrowserLifecycle(config);
  const server = await startHttpDaemonServer(lifecycle);

  const detected = (() => {
    try {
      return detectBrowser(config.browser);
    } catch {
      return null;
    }
  })();

  process.stderr.write(
    `rawcdp v${PACKAGE_VERSION} daemon listening on ${server.url}/mcp\n` +
      `  browser:   ${detected ? `${detected.name} (${detected.path})` : config.browser}\n` +
      `  mode:      ${config.mode} | transport: ${config.cdpUrl ? `ws-attach (${config.cdpUrl})` : config.transport}\n` +
      `  profile:   ${config.userDataDir}\n` +
      `  idle-sleep:${config.idleTimeoutSec}s | max-tabs: ${config.maxTabs}\n` +
      `  token:     ${config.tokenFile} (loaded)\n`
  );

  let exiting = false;
  const shutdown = async (signal: string) => {
    if (exiting) return;
    exiting = true;
    process.stderr.write(`\nrawcdp shutting down (${signal})...\n`);
    await server.stop().catch(() => {});
    await lifecycle.shutdown().catch(() => {});
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  // Keep daemon alive
  await new Promise(() => {});
}

async function runDoctorCommand(config: PilotConfig): Promise<void> {
  const browsers = detectAllBrowsers();
  const daemonUp = await isDaemonReachable(config.host, config.port, 250);
  const tokenExists = existsSync(config.tokenFile);
  const runtimeName = typeof Bun !== "undefined" ? `Bun ${Bun.version}` : `Node ${process.version}`;

  const report = {
    version: PACKAGE_VERSION,
    runtime: runtimeName,
    platform: platform(),
    display: {
      guiAvailable: hasGuiDisplay(),
      wayland: Boolean(process.env.WAYLAND_DISPLAY),
      x11: Boolean(process.env.DISPLAY),
      defaultMode: config.mode,
    },
    browsersDetected: browsers,
    selectedBrowser: browsers[0] ?? null,
    daemon: {
      url: `http://${config.host}:${config.port}/mcp`,
      reachable: daemonUp,
      tokenFile: config.tokenFile,
      tokenPresent: tokenExists,
    },
    defaults: {
      transport: config.transport,
      userDataDir: config.userDataDir,
      downloadDir: config.downloadDir,
      idleTimeoutSec: config.idleTimeoutSec,
      secretAllowlistDirs: config.secretDirs,
    },
  };
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}

export async function runCli(argv: string[]): Promise<number> {
  const parsed = parseCliArgs(argv);

  if (parsed.flags.version) {
    process.stdout.write(`${PACKAGE_VERSION}\n`);
    return 0;
  }

  // If invoked with no args and stdin is piped (non-TTY), default to zero-config stdio MCP!
  const cmd = parsed.command || (!process.stdin.isTTY && !parsed.flags.help ? "mcp" : "");

  if (parsed.flags.help || !cmd || cmd === "help") {
    process.stdout.write(HELP_TEXT);
    return 0;
  }

  const overrides = configOverridesFromFlags(parsed.flags);
  const standalone = Boolean(parsed.flags.standalone);

  if (cmd === "daemon") {
    const config = resolveConfig(overrides, true);
    await runDaemonCommand(config);
    return 0;
  }

  if (cmd === "mcp") {
    const config = resolveConfig(overrides, false);
    await runStdioMcp(config, { standalone });
    return 0;
  }

  const config = resolveConfig(overrides, false);

  if (cmd === "doctor") {
    await runDoctorCommand(config);
    return 0;
  }

  let res: ToolResult;

  if (cmd === "act") {
    const raw = parsed.positionals[0];
    if (!raw) {
      process.stderr.write("Usage: rawcdp act '<json steps array or act object>'\n");
      return 1;
    }
    let obj: unknown;
    try {
      obj = JSON.parse(raw);
    } catch (err) {
      process.stderr.write(
        `Invalid JSON for act steps: ${err instanceof Error ? err.message : String(err)}\n`
      );
      return 1;
    }
    if (!obj || typeof obj !== "object") {
      process.stderr.write("act expects a JSON steps array or act object.\n");
      return 1;
    }
    const args: Record<string, unknown> = Array.isArray(obj)
      ? { steps: obj }
      : (obj as Record<string, unknown>);
    if (strFlag(parsed.flags, "tab")) args.tab_id = strFlag(parsed.flags, "tab");
    if (strFlag(parsed.flags, "return")) args.return = strFlag(parsed.flags, "return");
    res = await callDaemonOrLocal(config, "browser_act", args, standalone);
  } else if (cmd === "goto") {
    const url = parsed.positionals[0];
    if (!url) {
      process.stderr.write("Usage: rawcdp goto <url>\n");
      return 1;
    }
    res = await callDaemonOrLocal(
      config,
      "browser_act",
      {
        tab_id: strFlag(parsed.flags, "tab"),
        steps: [{ op: "goto", url }],
        return: strFlag(parsed.flags, "return") ?? "digest",
      },
      standalone
    );
  } else if (cmd === "click") {
    const target = parsed.positionals[0];
    if (!target) {
      process.stderr.write("Usage: rawcdp click <@eN|selector>\n");
      return 1;
    }
    res = await callDaemonOrLocal(
      config,
      "browser_act",
      {
        tab_id: strFlag(parsed.flags, "tab"),
        steps: [{ op: "click", target }],
        return: strFlag(parsed.flags, "return") ?? "diff",
      },
      standalone
    );
  } else if (cmd === "type") {
    const target = parsed.positionals[0];
    const text = parsed.positionals.slice(1).join(" ");
    if (!target || !text) {
      process.stderr.write("Usage: rawcdp type <@eN|selector> <text> [--submit]\n");
      return 1;
    }
    res = await callDaemonOrLocal(
      config,
      "browser_act",
      {
        tab_id: strFlag(parsed.flags, "tab"),
        steps: [{ op: "type", target, text, submit: Boolean(parsed.flags.submit) }],
        return: strFlag(parsed.flags, "return") ?? "diff",
      },
      standalone
    );
  } else if (cmd === "inspect") {
    res = await callDaemonOrLocal(
      config,
      "browser_inspect",
      {
        tab_id: strFlag(parsed.flags, "tab"),
        view: strFlag(parsed.flags, "view") ?? "digest",
        scope: strFlag(parsed.flags, "scope") ?? "auto",
        query: strFlag(parsed.flags, "query"),
        annotate: Boolean(parsed.flags.annotate),
        full_page: Boolean(parsed.flags["full-page"]),
        max_chars: numFlag(parsed.flags, "max-chars"),
        save_to: strFlag(parsed.flags, "save-to"),
      },
      standalone
    );
  } else if (cmd === "net") {
    const sub = parsed.positionals[0] ?? "list";
    const action = sub === "block" ? "block_assets" : sub;
    res = await callDaemonOrLocal(
      config,
      "browser_net",
      {
        tab_id: strFlag(parsed.flags, "tab"),
        action,
        url_pattern: strFlag(parsed.flags, "url"),
        index: numFlag(parsed.flags, "index"),
        pick: strFlag(parsed.flags, "pick"),
        block_assets: strFlag(parsed.flags, "block-mode") ?? parsed.positionals[1],
        save_to: strFlag(parsed.flags, "save-to"),
      },
      standalone
    );
  } else if (cmd === "tabs") {
    const sub = parsed.positionals[0] ?? "list";
    const args: Record<string, unknown> = { action: sub };
    if (sub === "open") args.url = parsed.positionals[1];
    if (sub === "focus" || sub === "close") args.tab_id = parsed.positionals[1];
    if (sub === "fanout") {
      args.urls = parsed.positionals.slice(1);
      args.extract = strFlag(parsed.flags, "extract") ?? "text";
      args.block_assets = strFlag(parsed.flags, "block-assets");
      args.concurrency = numFlag(parsed.flags, "concurrency");
    }
    res = await callDaemonOrLocal(config, "browser_tabs", args, standalone);
  } else if (cmd === "session") {
    const sub = parsed.positionals[0] ?? "status";
    const action = sub === "handoff" ? "handoff_gui" : sub;
    res = await callDaemonOrLocal(
      config,
      "browser_session",
      {
        action,
        mode: strFlag(parsed.flags, "mode"),
        domain: strFlag(parsed.flags, "domain"),
        tab_id: strFlag(parsed.flags, "tab"),
        idle_timeout_sec: numFlag(parsed.flags, "idle-timeout"),
        reason: strFlag(parsed.flags, "reason"),
        timeout_sec: numFlag(parsed.flags, "timeout"),
        wait_sec: numFlag(parsed.flags, "wait"),
      },
      standalone
    );
  } else if (cmd === "handoff") {
    const sub = parsed.positionals[0] ?? "list";
    if (sub === "list") {
      const qs = parsed.flags.all ? "?all=1" : "";
      res = await callDaemonHandoff(config, "GET", `/handoff${qs}`);
    } else if (sub === "start") {
      const waitSec = numFlag(parsed.flags, "wait");
      const reason =
        strFlag(parsed.flags, "reason") ??
        (parsed.positionals.slice(1).join(" ").trim() || undefined);
      const timeoutSec = numFlag(parsed.flags, "timeout");
      const tabId = strFlag(parsed.flags, "tab");
      if (waitSec !== undefined) {
        res = await callDaemonOrLocal(
          config,
          "browser_session",
          {
            action: "handoff_remote",
            tab_id: tabId,
            mode: strFlag(parsed.flags, "mode"),
            reason,
            timeout_sec: timeoutSec,
            wait_sec: waitSec,
          },
          standalone
        );
      } else {
        const body: Record<string, unknown> = {};
        if (tabId) body.tab_id = tabId;
        if (reason) body.reason = reason;
        if (timeoutSec !== undefined) body.timeout_sec = timeoutSec;
        const quality = numFlag(parsed.flags, "quality");
        if (quality !== undefined) body.quality = quality;
        const maxWidth = numFlag(parsed.flags, "max-width");
        if (maxWidth !== undefined) body.max_width = maxWidth;
        res = await callDaemonHandoff(config, "POST", "/handoff", body);
      }
    } else if (sub === "complete") {
      const id = parsed.positionals[1];
      if (!id) {
        process.stderr.write(
          "Usage: rawcdp handoff complete <handoff_id> [--status done|cancelled] [--cancel] [--note <text>]\n"
        );
        return 1;
      }
      const status = parsed.flags.cancel ? "cancelled" : (strFlag(parsed.flags, "status") ?? "done");
      const body: Record<string, unknown> = { status };
      const note = strFlag(parsed.flags, "note");
      if (note) body.note = note;
      res = await callDaemonHandoff(
        config,
        "POST",
        `/handoff/${encodeURIComponent(id)}/complete`,
        body
      );
    } else {
      process.stderr.write(
        `Unknown handoff subcommand: "${sub}". Use: rawcdp handoff <start|list|complete>\n`
      );
      return 1;
    }
  } else if (cmd === "fetch") {
    const url = parsed.positionals[0];
    if (!url) {
      process.stderr.write("Usage: rawcdp fetch <url> [--pick <expr>] [--format auto|json|markdown|text]\n");
      return 1;
    }
    res = await callDaemonOrLocal(
      config,
      "browser_fetch",
      {
        url,
        pick: strFlag(parsed.flags, "pick"),
        format: strFlag(parsed.flags, "format") ?? "auto",
        escalate: Boolean(parsed.flags.escalate),
      },
      standalone
    );
  } else {
    process.stderr.write(`Unknown command: "${cmd}". Run "rawcdp --help" for usage.\n`);
    return 1;
  }

  process.stdout.write(`${res.text}\n`);
  return res.isError ? 1 : 0;
}
