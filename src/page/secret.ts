import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
} from "node:fs";
import { platform, tmpdir } from "node:os";
import { dirname, resolve, sep } from "node:path";

const MAX_SECRET_BYTES = 4096;
const MAX_REGEX_LEN = 256;

export class SecretSandboxError extends Error {
  constructor(message: string) {
    super(`Secret file rejected by sandbox: ${message}`);
    this.name = "SecretSandboxError";
  }
}

function resolveCanonicalDir(dir: string): string | null {
  try {
    return realpathSync(resolve(dir));
  } catch {
    return null;
  }
}

function isPathInsideDirs(canonicalPath: string, canonicalDirs: string[]): boolean {
  return canonicalDirs.some(
    (dir) =>
      canonicalPath === dir ||
      canonicalPath.startsWith(dir.endsWith(sep) ? dir : `${dir}${sep}`)
  );
}

/**
 * Strictly validates and reads a secret file before typing via `type_secret`.
 * Prompt-injection & TOCTOU defense:
 * 1. Rejects empty paths, NUL bytes, and symlink leaf files (`O_NOFOLLOW` + `lstat`).
 * 2. Opens FD atomically with O_NOFOLLOW and validates `fstatSync(fd)` directly on the FD.
 * 3. Requires canonical path strictly inside an allowlisted ephemeral directory.
 * 4. Requires regular file, size 1..4096 bytes, owner UID === current user, mode 0600/0400.
 */
export function readSandboxedSecretFile(secretFile: string, allowlistedDirs: string[]): string {
  if (!secretFile || typeof secretFile !== "string" || secretFile.includes("\0")) {
    throw new SecretSandboxError("invalid file path");
  }

  const candidate = resolve(secretFile);

  let lst;
  try {
    lst = lstatSync(candidate);
  } catch {
    throw new SecretSandboxError(`file not accessible: ${secretFile}`);
  }

  if (lst.isSymbolicLink()) {
    throw new SecretSandboxError("symlinks are strictly forbidden for secret_file");
  }

  if (!lst.isFile()) {
    throw new SecretSandboxError("secret_file must be a regular file");
  }

  let canonicalPath: string;
  try {
    canonicalPath = realpathSync(candidate);
  } catch {
    throw new SecretSandboxError("failed to resolve canonical path");
  }

  const canonicalAllowed = allowlistedDirs
    .map(resolveCanonicalDir)
    .filter((d): d is string => Boolean(d));

  if (!isPathInsideDirs(canonicalPath, canonicalAllowed)) {
    throw new SecretSandboxError(
      `path is outside allowlisted ephemeral directories (${allowlistedDirs.join(", ")})`
    );
  }

  // Open atomically with O_NOFOLLOW to prevent TOCTOU symlink-swap races
  const openFlags =
    constants.O_RDONLY | (typeof constants.O_NOFOLLOW === "number" ? constants.O_NOFOLLOW : 0);

  let fd: number;
  try {
    fd = openSync(candidate, openFlags);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ELOOP") {
      throw new SecretSandboxError("symlinks are strictly forbidden for secret_file");
    }
    throw new SecretSandboxError(`cannot open secret_file: ${code ?? "error"}`);
  }

  try {
    const fst = fstatSync(fd);
    if (!fst.isFile()) {
      throw new SecretSandboxError("secret_file must be a regular file");
    }
    if (fst.size === 0) {
      throw new SecretSandboxError("secret_file is empty");
    }
    if (fst.size > MAX_SECRET_BYTES) {
      throw new SecretSandboxError(`secret_file exceeds ${MAX_SECRET_BYTES} bytes limit`);
    }

    if (platform() !== "win32" && typeof process.getuid === "function") {
      if (fst.uid !== process.getuid()) {
        throw new SecretSandboxError("secret_file is not owned by the current user");
      }
      if ((fst.mode & 0o077) !== 0) {
        throw new SecretSandboxError(
          `secret_file has overly permissive permissions (mode 0${(fst.mode & 0o777).toString(8)}); require 0600 or 0400`
        );
      }
    }

    const raw = readFileSync(fd, "utf8");
    const stripped = raw.replace(/[\r\n]+$/, "");
    if (stripped.length === 0) {
      throw new SecretSandboxError("secret_file contains only whitespace/newlines");
    }
    return stripped;
  } finally {
    try {
      closeSync(fd);
    } catch {
      // ignore
    }
  }
}

/**
 * Validates `save_to` output paths against allowed output directories
 * (`downloadDir`, `/tmp`, `os.tmpdir()`, `$HELIUM_PILOT_OUTPUT_DIRS`) so a prompt-injected
 * page can never overwrite arbitrary dotfiles or SSH keys.
 */
export function validateOutputPath(filePath: string, allowedDirs: string[]): string {
  if (!filePath || typeof filePath !== "string" || filePath.includes("\0")) {
    throw new Error("Invalid save_to path");
  }
  const abs = resolve(filePath);
  const parent = dirname(abs);

  const extra = (process.env.HELIUM_PILOT_OUTPUT_DIRS ?? "")
    .split(platform() === "win32" ? ";" : ":")
    .filter(Boolean);
  const roots = [...new Set([...allowedDirs, tmpdir(), "/tmp", ...extra])];

  // Ensure downloadDir exists if writing inside it
  const canonicalRoots = roots
    .map((r) => {
      try {
        mkdirSync(resolve(r), { recursive: true });
      } catch {
        // ignore unwritable optional roots
      }
      return resolveCanonicalDir(r);
    })
    .filter((d): d is string => Boolean(d));

  // Reject symlink leaf if file already exists
  try {
    const lst = lstatSync(abs);
    if (lst.isSymbolicLink()) {
      throw new Error("save_to target cannot be a symbolic link");
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
      throw err;
    }
  }

  let canonicalParent: string;
  try {
    canonicalParent = realpathSync(parent);
  } catch {
    // Parent does not exist yet; check its nearest existing ancestor
    let probe = parent;
    while (probe !== dirname(probe)) {
      try {
        canonicalParent = realpathSync(probe);
        break;
      } catch {
        probe = dirname(probe);
      }
    }
    canonicalParent = canonicalParent! ?? resolve(parent);
  }

  if (!isPathInsideDirs(canonicalParent, canonicalRoots)) {
    throw new Error(
      `save_to path "${filePath}" is outside allowed output directories (${roots.join(", ")})`
    );
  }

  mkdirSync(parent, { recursive: true });
  return abs;
}

const ALLOWED_NAV_PROTOCOLS = new Set(["http:", "https:", "about:", "data:"]);

/**
 * Enforces safe navigation URL schemes, blocking local file/internal browser exfiltration
 * (`file://`, `chrome://`, `chrome-extension://`, `javascript:`, `view-source:`).
 */
export function assertSafeNavigationUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) throw new Error("Navigation URL cannot be empty");
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid navigation URL: "${rawUrl}"`);
  }
  if (!ALLOWED_NAV_PROTOCOLS.has(parsed.protocol)) {
    throw new Error(
      `Blocked unsafe navigation protocol "${parsed.protocol}" (allowed: http, https, about:blank, data)`
    );
  }
  if (parsed.protocol === "about:" && parsed.href !== "about:blank") {
    throw new Error(`Blocked unsafe about: URL "${rawUrl}" (only about:blank is allowed)`);
  }
  return parsed.href;
}

/**
 * Bounded regex compiler preventing oversized/malformed patterns from crashing or stalling.
 */
export function safeCompileRegex(pattern: string, flags = "i"): RegExp {
  if (pattern.length > MAX_REGEX_LEN) {
    throw new Error(`Regex pattern exceeds maximum length of ${MAX_REGEX_LEN} characters`);
  }
  // Reject obvious nested-quantifier catastrophic patterns like (a+)+ or (.*)*
  if (/\([^)]*[+*][^)]*\)[+*{]/.test(pattern)) {
    throw new Error(`Rejected potentially catastrophic nested-quantifier regex: "${pattern}"`);
  }
  try {
    return new RegExp(pattern, flags);
  } catch (err) {
    throw new Error(
      `Invalid regex pattern "${pattern}": ${err instanceof Error ? err.message : String(err)}`
    );
  }
}

/**
 * Secret redaction filter ensuring typed secret bytes can never leak into
 * diffs, DOM snapshots, error messages, or logs.
 */
export class SecretRedactor {
  private readonly secrets = new Set<string>();

  add(secret: string): void {
    if (!secret || secret.length < 2) return;
    if (this.secrets.size >= 32) {
      const oldest = this.secrets.values().next().value;
      if (oldest) this.secrets.delete(oldest);
    }
    this.secrets.add(secret);
    try {
      const encoded = encodeURIComponent(secret);
      if (encoded !== secret) this.secrets.add(encoded);
    } catch {
      // ignore
    }
    try {
      const jsonEscaped = JSON.stringify(secret).slice(1, -1);
      if (jsonEscaped !== secret) this.secrets.add(jsonEscaped);
    } catch {
      // ignore
    }
  }

  get hasSecrets(): boolean {
    return this.secrets.size > 0;
  }

  redact(text: string): string {
    if (this.secrets.size === 0 || !text) return text;
    let out = text;
    for (const s of this.secrets) {
      if (out.includes(s)) {
        out = out.split(s).join("[REDACTED_SECRET]");
      }
    }
    return out;
  }

  clear(): void {
    this.secrets.clear();
  }
}
