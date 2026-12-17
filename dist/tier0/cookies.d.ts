import type { BrowserLifecycle } from "../browser/lifecycle.ts";
export interface CookieEntry {
    name: string;
    value: string;
    domain: string;
    path: string;
    secure: boolean;
    httpOnly: boolean;
}
export declare function decryptChromiumCookieValue(encrypted: Uint8Array, hostKey: string, schemaVersion: number, v11Password?: string | null): string | null;
/**
 * Modular Tier-0 Cookie Bridge:
 * 1. If browser is awake: pulls fresh cookies via CDP `Storage.getCookies` (~10ms).
 * 2. If browser is asleep: copies `<userDataDir>/Default/Cookies` read-only and decrypts v10/v11 + v24 SHA-256 cookies.
 */
export declare function getCookiesForUrl(targetUrl: string, opts?: {
    lifecycle?: BrowserLifecycle;
    userDataDir?: string;
}): Promise<CookieEntry[]>;
