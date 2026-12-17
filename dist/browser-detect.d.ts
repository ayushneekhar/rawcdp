import type { BrowserMode, PilotConfig } from "./config.ts";
export type BrowserKind = "helium" | "chrome" | "chromium" | "brave" | "edge" | "unknown";
export interface DetectedBrowser {
    path: string;
    kind: BrowserKind;
    name: string;
}
export declare function inferBrowserKind(executablePath: string): BrowserKind;
export declare function detectAllBrowsers(osPlatform?: NodeJS.Platform): DetectedBrowser[];
export declare function detectBrowser(browserSetting?: string, osPlatform?: NodeJS.Platform): DetectedBrowser;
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
export declare function buildLaunchArgs(opts: BuildLaunchArgsOptions): string[];
