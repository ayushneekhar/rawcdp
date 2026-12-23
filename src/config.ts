import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, chmodSync, writeFileSync } from "node:fs";
import { homedir, platform, tmpdir } from "node:os";
import { join, resolve } from "node:path";

export type BrowserMode = "gui" | "headless";
export type TransportMode = "pipe" | "ws";

export interface PilotConfig {
  host: string;
  port: number;
  allowRemote: boolean;
  token: string;
  tokenFile: string;
  browser: string; // "auto" or explicit executable path
  userDataDir: string;
  cdpUrl?: string;
  attachPort: number; // optional existing CDP port to probe on SingletonLock / explicit attach (0 disables)
  mode: BrowserMode;
  transport: TransportMode;
  wsPort: number; // used only when transport === "ws" (0 = ephemeral free port)
  idleTimeoutSec: number;
  maxTabs: number;
  downloadDir: string;
  secretDirs: string[];
  disableHeliumNoise: boolean;
  enableWebMCP: boolean;
  splitClientHello: boolean;
  enableFetchTool: boolean;
  autoDaemon: boolean;
  debug: boolean;
  handoffHookUrl?: string;
  handoffHookTokenFile?: string;
  handoffHookHeader?: string;
}

export function getConfigDir(): string {
  const xdg = process.env.XDG_CONFIG_HOME;
  if (xdg && xdg.trim().length > 0) {
    return join(xdg, "rawcdp");
  }
  if (platform() === "darwin") {
    return join(homedir(), "Library", "Application Support", "rawcdp");
  }
  return join(homedir(), ".config", "rawcdp");
}

export function getCacheDir(): string {
  const xdg = process.env.XDG_CACHE_HOME;
  if (xdg && xdg.trim().length > 0) {
    return join(xdg, "rawcdp");
  }
  if (platform() === "darwin") {
    return join(homedir(), "Library", "Caches", "rawcdp");
  }
  return join(homedir(), ".cache", "rawcdp");
}

export function hasGuiDisplay(): boolean {
  if (platform() === "darwin" || platform() === "win32") return true;
  return Boolean(process.env.WAYLAND_DISPLAY || process.env.DISPLAY);
}

export function defaultSecretDirs(): string[] {
  const dirs: string[] = [];
  const add = (p?: string) => {
    if (!p || !p.trim()) return;
    const resolved = resolve(p.trim());
    if (!dirs.includes(resolved)) dirs.push(resolved);
  };
  add(tmpdir());
  add("/tmp");
  add(process.env.XDG_RUNTIME_DIR);
  // T3 Code's one-use secret files. Only the `files` leaf: its parent holds long-lived credentials.
  add(join(homedir(), ".t3", "userdata", "secrets", "files"));
  const extra = process.env.RAWCDP_SECRET_DIRS;
  if (extra) {
    const sep = platform() === "win32" ? ";" : ":";
    for (const part of extra.split(sep)) {
      add(part);
    }
  }
  return dirs;
}

export function loadOrCreateToken(tokenFile: string, explicitToken?: string): string {
  if (explicitToken && explicitToken.trim().length > 0) {
    return explicitToken.trim();
  }
  const envToken = process.env.RAWCDP_TOKEN;
  if (envToken && envToken.trim().length > 0) {
    return envToken.trim();
  }
  if (existsSync(tokenFile)) {
    const existing = readFileSync(tokenFile, "utf8").trim();
    if (existing.length >= 16) return existing;
  }
  const dir = resolve(tokenFile, "..");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const fresh = randomBytes(32).toString("hex");
  writeFileSync(tokenFile, `${fresh}\n`, { mode: 0o600 });
  try {
    chmodSync(tokenFile, 0o600);
  } catch {
    // ignore on platforms without POSIX chmod
  }
  return fresh;
}

export function readExistingToken(tokenFile: string, explicitToken?: string): string | undefined {
  if (explicitToken && explicitToken.trim().length > 0) return explicitToken.trim();
  const envToken = process.env.RAWCDP_TOKEN;
  if (envToken && envToken.trim().length > 0) return envToken.trim();
  if (existsSync(tokenFile)) {
    const existing = readFileSync(tokenFile, "utf8").trim();
    if (existing.length > 0) return existing;
  }
  return undefined;
}

export function isLoopbackHost(host: string): boolean {
  const h = host.trim().toLowerCase().replace(/^\[|\]$/g, "");
  return h === "127.0.0.1" || h === "localhost" || h === "::1";
}

function parseBoolEnv(name: string, fallback: boolean): boolean {
  const v = process.env[name];
  if (v === undefined) return fallback;
  const s = v.trim().toLowerCase();
  if (s === "1" || s === "true" || s === "yes" || s === "on") return true;
  if (s === "0" || s === "false" || s === "no" || s === "off") return false;
  return fallback;
}

function parseIntEnv(name: string, fallback: number): number {
  const v = process.env[name];
  if (v === undefined || v.trim() === "") return fallback;
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? n : fallback;
}

export function resolveConfig(overrides: Partial<PilotConfig> = {}, createToken = false): PilotConfig {
  const cfgDir = getConfigDir();
  const tokenFile = overrides.tokenFile ?? process.env.RAWCDP_TOKEN_FILE ?? join(cfgDir, "token");
  const token = createToken
    ? loadOrCreateToken(tokenFile, overrides.token)
    : (readExistingToken(tokenFile, overrides.token) ?? "");

  const host = overrides.host ?? process.env.RAWCDP_HOST ?? "127.0.0.1";
  const allowRemote = overrides.allowRemote ?? parseBoolEnv("RAWCDP_ALLOW_REMOTE", false);
  if (!allowRemote && !isLoopbackHost(host)) {
    throw new Error(
      `Refusing to bind non-loopback host "${host}" without explicit allowRemote (--allow-remote).`
    );
  }

  const rawMode = (overrides.mode ?? process.env.RAWCDP_MODE)?.toLowerCase();
  const mode: BrowserMode =
    rawMode === "headless" ? "headless" : rawMode === "gui" ? "gui" : hasGuiDisplay() ? "gui" : "headless";

  const rawTransport = (overrides.transport ?? process.env.RAWCDP_TRANSPORT)?.toLowerCase();
  const transport: TransportMode = rawTransport === "ws" ? "ws" : "pipe";

  const cdpUrl = overrides.cdpUrl ?? process.env.RAWCDP_CDP_URL ?? undefined;
  const rawHookUrl = overrides.handoffHookUrl ?? process.env.RAWCDP_HANDOFF_HOOK_URL;
  const rawHookTokenFile =
    overrides.handoffHookTokenFile ?? process.env.RAWCDP_HANDOFF_HOOK_TOKEN_FILE;
  const rawHookHeader =
    overrides.handoffHookHeader ?? process.env.RAWCDP_HANDOFF_HOOK_HEADER;

  const secretDirs = overrides.secretDirs
    ? [...new Set([...defaultSecretDirs(), ...overrides.secretDirs.map((d) => resolve(d))])]
    : defaultSecretDirs();

  return {
    host,
    port: overrides.port ?? parseIntEnv("RAWCDP_PORT", 9223),
    allowRemote,
    token,
    tokenFile,
    browser: overrides.browser ?? process.env.RAWCDP_BROWSER ?? "auto",
    userDataDir:
      overrides.userDataDir ??
      process.env.RAWCDP_USER_DATA_DIR ??
      join(cfgDir, "profile"),
    cdpUrl: cdpUrl && cdpUrl.trim().length > 0 ? cdpUrl.trim() : undefined,
    attachPort: overrides.attachPort ?? parseIntEnv("RAWCDP_ATTACH_PORT", 9222),
    mode,
    transport,
    wsPort: overrides.wsPort ?? parseIntEnv("RAWCDP_WS_PORT", 0),
    idleTimeoutSec: overrides.idleTimeoutSec ?? parseIntEnv("RAWCDP_IDLE_TIMEOUT", 180),
    maxTabs: overrides.maxTabs ?? parseIntEnv("RAWCDP_MAX_TABS", 6),
    downloadDir:
      overrides.downloadDir ??
      process.env.RAWCDP_DOWNLOAD_DIR ??
      join(homedir(), "Downloads", "rawcdp"),
    secretDirs,
    disableHeliumNoise:
      overrides.disableHeliumNoise ?? parseBoolEnv("RAWCDP_DISABLE_HELIUM_NOISE", false),
    enableWebMCP: overrides.enableWebMCP ?? parseBoolEnv("RAWCDP_ENABLE_WEBMCP", true),
    splitClientHello:
      overrides.splitClientHello ?? parseBoolEnv("RAWCDP_SPLIT_CLIENT_HELLO", false),
    enableFetchTool: overrides.enableFetchTool ?? parseBoolEnv("RAWCDP_ENABLE_FETCH", false),
    autoDaemon: overrides.autoDaemon ?? parseBoolEnv("RAWCDP_AUTO_DAEMON", true),
    debug: overrides.debug ?? parseBoolEnv("RAWCDP_DEBUG", false),
    handoffHookUrl: rawHookUrl && rawHookUrl.trim().length > 0 ? rawHookUrl.trim() : undefined,
    handoffHookTokenFile:
      rawHookTokenFile && rawHookTokenFile.trim().length > 0
        ? rawHookTokenFile.trim()
        : undefined,
    handoffHookHeader:
      rawHookHeader && rawHookHeader.trim().length > 0
        ? rawHookHeader.trim()
        : undefined,
  };
}
