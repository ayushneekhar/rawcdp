import { accessSync, constants, existsSync } from "node:fs";
import { platform } from "node:os";
import { basename, join } from "node:path";
import type { BrowserMode, PilotConfig } from "./config.ts";

export type BrowserKind = "helium" | "chrome" | "chromium" | "brave" | "edge" | "unknown";

export interface DetectedBrowser {
  path: string;
  kind: BrowserKind;
  name: string;
}

interface Candidate {
  kind: BrowserKind;
  name: string;
  paths: string[];
  bins: string[];
}

const LINUX_CANDIDATES: Candidate[] = [
  {
    kind: "helium",
    name: "Helium",
    paths: [
      "/opt/helium/helium",
      "/usr/local/bin/helium",
      "/usr/bin/helium",
      "/usr/bin/helium-browser",
    ],
    bins: ["helium", "helium-browser"],
  },
  {
    kind: "chrome",
    name: "Google Chrome",
    paths: [
      "/usr/bin/google-chrome-stable",
      "/usr/bin/google-chrome",
      "/opt/google/chrome/chrome",
      "/usr/bin/google-chrome-beta",
    ],
    bins: ["google-chrome-stable", "google-chrome"],
  },
  {
    kind: "chromium",
    name: "Chromium",
    paths: [
      "/usr/bin/chromium",
      "/usr/bin/chromium-browser",
      "/snap/bin/chromium",
      "/usr/lib/chromium/chromium",
    ],
    bins: ["chromium", "chromium-browser"],
  },
  {
    kind: "brave",
    name: "Brave",
    paths: [
      "/usr/bin/brave-browser-stable",
      "/usr/bin/brave-browser",
      "/opt/brave.com/brave/brave",
    ],
    bins: ["brave-browser", "brave"],
  },
  {
    kind: "edge",
    name: "Microsoft Edge",
    paths: [
      "/usr/bin/microsoft-edge-stable",
      "/usr/bin/microsoft-edge",
      "/opt/microsoft/msedge/msedge",
    ],
    bins: ["microsoft-edge-stable", "microsoft-edge"],
  },
];

const MACOS_CANDIDATES: Candidate[] = [
  {
    kind: "helium",
    name: "Helium",
    paths: ["/Applications/Helium.app/Contents/MacOS/Helium"],
    bins: ["helium"],
  },
  {
    kind: "chrome",
    name: "Google Chrome",
    paths: [
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Google Chrome Beta.app/Contents/MacOS/Google Chrome Beta",
    ],
    bins: ["google-chrome"],
  },
  {
    kind: "chromium",
    name: "Chromium",
    paths: ["/Applications/Chromium.app/Contents/MacOS/Chromium"],
    bins: ["chromium"],
  },
  {
    kind: "brave",
    name: "Brave",
    paths: ["/Applications/Brave Browser.app/Contents/MacOS/Brave Browser"],
    bins: ["brave-browser"],
  },
  {
    kind: "edge",
    name: "Microsoft Edge",
    paths: ["/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"],
    bins: ["microsoft-edge"],
  },
];

function isExecutable(filePath: string): boolean {
  try {
    if (!existsSync(filePath)) return false;
    accessSync(filePath, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function findInPath(binName: string, envPath = process.env.PATH ?? ""): string | null {
  const dirs = envPath.split(platform() === "win32" ? ";" : ":").filter(Boolean);
  for (const dir of dirs) {
    const full = join(dir, binName);
    if (isExecutable(full)) return full;
  }
  return null;
}

export function inferBrowserKind(executablePath: string): BrowserKind {
  const lower = executablePath.toLowerCase();
  const base = basename(lower);
  if (lower.includes("helium")) return "helium";
  if (base.includes("brave") || lower.includes("/brave")) return "brave";
  if (base.includes("msedge") || base.includes("edge") || lower.includes("microsoft edge")) {
    return "edge";
  }
  if (base.includes("chromium")) return "chromium";
  if (base.includes("chrome")) return "chrome";
  return "unknown";
}

export function detectAllBrowsers(osPlatform: NodeJS.Platform = platform()): DetectedBrowser[] {
  const candidates = osPlatform === "darwin" ? MACOS_CANDIDATES : LINUX_CANDIDATES;
  const found: DetectedBrowser[] = [];
  const seenPaths = new Set<string>();

  for (const cand of candidates) {
    for (const p of cand.paths) {
      if (!seenPaths.has(p) && isExecutable(p)) {
        seenPaths.add(p);
        found.push({ path: p, kind: cand.kind, name: cand.name });
        break;
      }
    }
    if (found.some((f) => f.kind === cand.kind)) continue;
    for (const bin of cand.bins) {
      const p = findInPath(bin);
      if (p && !seenPaths.has(p)) {
        seenPaths.add(p);
        found.push({ path: p, kind: cand.kind, name: cand.name });
        break;
      }
    }
  }
  return found;
}

export function detectBrowser(
  browserSetting = "auto",
  osPlatform: NodeJS.Platform = platform()
): DetectedBrowser {
  if (browserSetting && browserSetting !== "auto") {
    const direct = isExecutable(browserSetting) ? browserSetting : findInPath(browserSetting);
    if (!direct) {
      throw new Error(
        `Configured browser executable not found or not executable: "${browserSetting}"`
      );
    }
    const kind = inferBrowserKind(direct);
    const labelMap: Record<BrowserKind, string> = {
      helium: "Helium",
      chrome: "Google Chrome",
      chromium: "Chromium",
      brave: "Brave",
      edge: "Microsoft Edge",
      unknown: basename(direct),
    };
    return { path: direct, kind, name: labelMap[kind] };
  }

  const all = detectAllBrowsers(osPlatform);
  const best = all[0];
  if (!best) {
    throw new Error(
      "No Chromium-based browser found (searched Helium, Google Chrome, Chromium, Brave, Edge). " +
        "Install Helium/Chrome or pass --browser /path/to/browser."
    );
  }
  return best;
}

export interface BuildLaunchArgsOptions {
  browser: DetectedBrowser;
  config: PilotConfig;
  mode: BrowserMode;
  transport: "pipe" | "ws";
  wsPort?: number;
  waylandDisplay?: string | undefined;
  osPlatform?: NodeJS.Platform;
}

/**
 * Build optimal Chromium / Helium launch flags.
 * NEVER passes --enable-automation (stealth invariant).
 */
export function buildLaunchArgs(opts: BuildLaunchArgsOptions): string[] {
  const { browser, config, mode, transport } = opts;
  const osPlat = opts.osPlatform ?? platform();
  const wayland = opts.waylandDisplay !== undefined ? opts.waylandDisplay : process.env.WAYLAND_DISPLAY;

  const args: string[] = [
    `--user-data-dir=${config.userDataDir}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--no-pings",
    "--disable-blink-features=AutomationControlled",
    "--process-per-site",
    "--disable-background-timer-throttling",
    "--disable-backgrounding-occluded-windows",
    "--disable-renderer-backgrounding",
  ];

  // Transport: --remote-debugging-pipe (primary, zero TCP port) or loopback WS
  if (transport === "pipe") {
    args.push("--remote-debugging-pipe");
  } else {
    const port = opts.wsPort ?? config.wsPort;
    args.push(`--remote-debugging-port=${port}`);
    args.push("--remote-debugging-address=127.0.0.1");
  }

  if (mode === "headless") {
    args.push("--headless=new");
  } else if (osPlat === "linux" && wayland) {
    // Drops XWayland fallback negotiation on Wayland (~50ms faster cold boot)
    args.push("--ozone-platform=wayland");
  }

  if (osPlat === "linux" && process.env.HELIUM_PILOT_PASSWORD_STORE) {
    args.push(`--password-store=${process.env.HELIUM_PILOT_PASSWORD_STORE}`);
  }

  // Feature flags merged cleanly into single --disable-features / --enable-features
  const disableFeatures: string[] = [];
  const enableFeatures: string[] = [];

  if (browser.kind === "helium") {
    // Helium enables InfiniteTabsFreezing by default, which stalls background CDP tabs
    disableFeatures.push("InfiniteTabsFreezing");
    if (config.disableHeliumNoise) {
      disableFeatures.push("HeliumNoise");
    }
    if (config.splitClientHello) {
      enableFeatures.push("HeliumSplitClientHello");
    }
  }

  if (config.enableWebMCP) {
    enableFeatures.push("WebMCP");
  }

  if (disableFeatures.length > 0) {
    args.push(`--disable-features=${disableFeatures.join(",")}`);
  }
  if (enableFeatures.length > 0) {
    args.push(`--enable-features=${enableFeatures.join(",")}`);
  }

  // Start on an instant lightweight blank tab (no heavy NTP preload)
  args.push("about:blank");

  return args;
}
