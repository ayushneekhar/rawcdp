import { execFileSync } from "node:child_process";
import { createDecipheriv, createHash, pbkdf2Sync } from "node:crypto";
import { copyFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { platform, tmpdir } from "node:os";
import { join } from "node:path";
import type { BrowserLifecycle } from "../browser/lifecycle.ts";

export interface CookieEntry {
  name: string;
  value: string;
  domain: string;
  path: string;
  secure: boolean;
  httpOnly: boolean;
}

let cachedV11Password: string | null | undefined;

function getLinuxV11Password(): string | null {
  if (cachedV11Password !== undefined) return cachedV11Password;
  if (platform() !== "linux") {
    cachedV11Password = null;
    return null;
  }

  // Try standard libsecret lookup via secret-tool (GNOME Keyring / KWallet Secret Service)
  const lookups: Array<[string, string[]]> = [
    ["secret-tool", ["lookup", "xdg:schema", "chrome_libsecret_os_crypt_password_v2", "application", "chrome"]],
    ["secret-tool", ["lookup", "application", "helium"]],
    ["secret-tool", ["lookup", "application", "chromium"]],
    ["secret-tool", ["lookup", "application", "chrome"]],
  ];
  for (const [cmd, args] of lookups) {
    try {
      const out = execFileSync(cmd, args, {
        encoding: "utf8",
        timeout: 1500,
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
      if (out.length > 0) {
        cachedV11Password = out;
        return out;
      }
    } catch {
      // try next
    }
  }
  cachedV11Password = null;
  return null;
}

export function decryptChromiumCookieValue(
  encrypted: Uint8Array,
  hostKey: string,
  schemaVersion: number,
  v11Password?: string | null
): string | null {
  if (encrypted.length < 4) return null;
  const prefix = Buffer.from(encrypted.subarray(0, 3)).toString("ascii");
  if (prefix !== "v10" && prefix !== "v11") {
    // Plaintext cookie
    return Buffer.from(encrypted).toString("utf8");
  }

  const secret = prefix === "v10" ? "peanuts" : v11Password ?? getLinuxV11Password();
  if (!secret) return null;

  try {
    const key = pbkdf2Sync(secret, "saltysalt", 1, 16, "sha1");
    const iv = Buffer.alloc(16, 0x20); // 16 ASCII spaces
    const decipher = createDecipheriv("aes-128-cbc", key, iv);
    const decrypted = Buffer.concat([
      decipher.update(encrypted.subarray(3)),
      decipher.final(),
    ]);

    // Chromium DB schema v24+ prepends 32-byte SHA-256(host_key) before cookie value
    if (schemaVersion >= 24 && decrypted.length >= 32) {
      const expectedHash = createHash("sha256").update(hostKey).digest();
      if (decrypted.subarray(0, 32).equals(expectedHash)) {
        return decrypted.subarray(32).toString("utf8");
      }
    }
    return decrypted.toString("utf8");
  } catch {
    return null;
  }
}

function cookieMatchesUrl(cookieDomain: string, cookiePath: string, url: URL): boolean {
  const host = url.hostname.toLowerCase();
  const dom = cookieDomain.toLowerCase();
  const domClean = dom.startsWith(".") ? dom.slice(1) : dom;
  const hostMatch = host === domClean || (dom.startsWith(".") && host.endsWith(`.${domClean}`));
  if (!hostMatch) return false;
  if (!cookiePath || cookiePath === "/") return true;
  return url.pathname.startsWith(cookiePath);
}

/**
 * Modular Tier-0 Cookie Bridge:
 * 1. If browser is awake: pulls fresh cookies via CDP `Storage.getCookies` (~10ms).
 * 2. If browser is asleep: copies `<userDataDir>/Default/Cookies` read-only and decrypts v10/v11 + v24 SHA-256 cookies.
 */
export async function getCookiesForUrl(
  targetUrl: string,
  opts: { lifecycle?: BrowserLifecycle; userDataDir?: string } = {}
): Promise<CookieEntry[]> {
  const url = new URL(targetUrl);

  // Fast path 1: browser already awake -> CDP Storage.getCookies
  if (opts.lifecycle?.isRunning && opts.lifecycle.cdpClient) {
    try {
      const res = await opts.lifecycle.cdpClient.send<{
        cookies?: Array<{
          name: string;
          value: string;
          domain: string;
          path: string;
          secure?: boolean;
          httpOnly?: boolean;
          expires?: number;
        }>;
      }>("Storage.getCookies");
      const nowSec = Date.now() / 1000;
      return (res.cookies ?? [])
        .filter((c) => {
          if (c.expires && c.expires > 0 && c.expires < nowSec) return false;
          if (c.secure && url.protocol !== "https:") return false;
          return cookieMatchesUrl(c.domain, c.path, url);
        })
        .map((c) => ({
          name: c.name,
          value: c.value,
          domain: c.domain,
          path: c.path,
          secure: Boolean(c.secure),
          httpOnly: Boolean(c.httpOnly),
        }));
    } catch {
      // fall through to offline SQLite
    }
  }

  // Fast path 2: offline SQLite read-only snapshot (0 MB browser RAM)
  const dir = opts.userDataDir ?? opts.lifecycle?.config.userDataDir;
  if (!dir) return [];
  const dbSrc = join(dir, "Default", "Cookies");
  if (!existsSync(dbSrc)) return [];

  const tmp = mkdtempSync(join(tmpdir(), "hp-cookies-"));
  const dbCopy = join(tmp, "Cookies");
  try {
    copyFileSync(dbSrc, dbCopy);
    // Load bun:sqlite dynamically so bundle stays Node-compatible too
    const sqliteMod = (await import("bun:sqlite").catch(() => null)) as
      | { Database: new (path: string, opts?: { readonly?: boolean }) => { query: (sql: string) => { all: () => Array<Record<string, unknown>>; get: () => Record<string, unknown> | null }; close: () => void } }
      | null;
    if (!sqliteMod) return [];

    const db = new sqliteMod.Database(dbCopy, { readonly: true });
    try {
      const metaRow = db.query("SELECT value FROM meta WHERE key = 'version'").get();
      const schemaVersion = Number(metaRow?.value ?? 20);
      const rows = db
        .query(
          "SELECT host_key, name, value, encrypted_value, path, is_secure, is_httponly, expires_utc FROM cookies"
        )
        .all();

      // Chrome epoch is 1601-01-01 in microseconds
      const nowChromeUs = (Date.now() + 11_644_473_600_000) * 1000;
      const out: CookieEntry[] = [];

      for (const r of rows) {
        const hostKey = String(r.host_key ?? "");
        const path = String(r.path ?? "/");
        const isSecure = Boolean(r.is_secure);
        const expiresUtc = Number(r.expires_utc ?? 0);
        if (expiresUtc > 0 && expiresUtc < nowChromeUs) continue;
        if (isSecure && url.protocol !== "https:") continue;
        if (!cookieMatchesUrl(hostKey, path, url)) continue;

        let val = String(r.value ?? "");
        if (!val && r.encrypted_value instanceof Uint8Array && r.encrypted_value.length > 0) {
          const dec = decryptChromiumCookieValue(r.encrypted_value, hostKey, schemaVersion);
          if (dec === null) continue;
          val = dec;
        }
        if (!val) continue;

        out.push({
          name: String(r.name ?? ""),
          value: val,
          domain: hostKey,
          path,
          secure: isSecure,
          httpOnly: Boolean(r.is_httponly),
        });
      }
      return out;
    } finally {
      db.close();
    }
  } catch {
    return [];
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
