export declare class SecretSandboxError extends Error {
    constructor(message: string);
}
/**
 * Strictly validates and reads a secret file before typing via `type_secret`.
 * Prompt-injection & TOCTOU defense:
 * 1. Rejects empty paths, NUL bytes, and symlink leaf files (`O_NOFOLLOW` + `lstat`).
 * 2. Opens FD atomically with O_NOFOLLOW and validates `fstatSync(fd)` directly on the FD.
 * 3. Requires canonical path strictly inside an allowlisted ephemeral directory.
 * 4. Requires regular file, size 1..4096 bytes, owner UID === current user, mode 0600/0400.
 */
export declare function readSandboxedSecretFile(secretFile: string, allowlistedDirs: string[]): string;
/**
 * Validates `save_to` output paths against allowed output directories
 * (`downloadDir`, `/tmp`, `os.tmpdir()`, `$RAWCDP_OUTPUT_DIRS`) so a prompt-injected
 * page can never overwrite arbitrary dotfiles or SSH keys.
 */
export declare function validateOutputPath(filePath: string, allowedDirs: string[]): string;
/**
 * Enforces safe navigation URL schemes, blocking local file/internal browser exfiltration
 * (`file://`, `chrome://`, `chrome-extension://`, `javascript:`, `view-source:`).
 */
export declare function assertSafeNavigationUrl(rawUrl: string): string;
/**
 * Bounded regex compiler preventing oversized/malformed patterns from crashing or stalling.
 */
export declare function safeCompileRegex(pattern: string, flags?: string): RegExp;
/**
 * Secret redaction filter ensuring typed secret bytes can never leak into
 * diffs, DOM snapshots, error messages, or logs.
 */
export declare class SecretRedactor {
    private readonly secrets;
    add(secret: string): void;
    get hasSecrets(): boolean;
    redact(text: string): string;
    clear(): void;
}
