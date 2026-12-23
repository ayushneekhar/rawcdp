import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { defaultSecretDirs } from "../src/config.ts";
import {
  assertSafeNavigationUrl,
  readSandboxedSecretFile,
  safeCompileRegex,
  SecretRedactor,
  SecretSandboxError,
  validateOutputPath,
} from "../src/page/secret.ts";

const sandboxRoot = mkdtempSync(join(tmpdir(), "hp-secret-test-"));
const outsideRoot = mkdtempSync(join(tmpdir(), "hp-outside-test-"));

afterAll(() => {
  rmSync(sandboxRoot, { recursive: true, force: true });
  rmSync(outsideRoot, { recursive: true, force: true });
});

describe("Secret Sandbox & Prompt-Injection Defenses", () => {
  test("accepts valid 0600 file inside allowlisted dir and strips trailing newline", () => {
    const p = join(sandboxRoot, "otp.txt");
    writeFileSync(p, "my-s3cr3t-OTP!\n", { mode: 0o600 });
    chmodSync(p, 0o600);
    expect(readSandboxedSecretFile(p, [sandboxRoot])).toBe("my-s3cr3t-OTP!");
  });

  test("default allowlist includes only the T3 Code one-use secret dir, not its credential parent", () => {
    const secretsDir = join(homedir(), ".t3", "userdata", "secrets");
    const dirs = defaultSecretDirs();
    expect(dirs).toContain(join(secretsDir, "files"));
    expect(dirs).not.toContain(secretsDir);
    expect(dirs).not.toContain(homedir());
  });

  test("rejects world-readable (0644) and group-readable (0640) secret files", () => {
    const p1 = join(sandboxRoot, "world.txt");
    writeFileSync(p1, "secret123", { mode: 0o644 });
    chmodSync(p1, 0o644);
    expect(() => readSandboxedSecretFile(p1, [sandboxRoot])).toThrow(SecretSandboxError);

    const p2 = join(sandboxRoot, "group.txt");
    writeFileSync(p2, "secret123", { mode: 0o640 });
    chmodSync(p2, 0o640);
    expect(() => readSandboxedSecretFile(p2, [sandboxRoot])).toThrow(SecretSandboxError);
  });

  test("rejects symlinks even when pointing inside allowlist or outside to sensitive dirs", () => {
    const realFile = join(sandboxRoot, "real.txt");
    writeFileSync(realFile, "secret", { mode: 0o600 });
    chmodSync(realFile, 0o600);

    const symInside = join(sandboxRoot, "link-inside.txt");
    symlinkSync(realFile, symInside);
    expect(() => readSandboxedSecretFile(symInside, [sandboxRoot])).toThrow(SecretSandboxError);

    const extFile = join(outsideRoot, "private.key");
    writeFileSync(extFile, "private-key-material", { mode: 0o600 });
    chmodSync(extFile, 0o600);
    const symOutside = join(sandboxRoot, "link-escape.txt");
    symlinkSync(extFile, symOutside);
    expect(() => readSandboxedSecretFile(symOutside, [sandboxRoot])).toThrow(SecretSandboxError);
  });

  test("rejects files outside allowlist (~/, /etc/passwd, traversal ..)", () => {
    const ext = join(outsideRoot, "outside.txt");
    writeFileSync(ext, "nope", { mode: 0o600 });
    chmodSync(ext, 0o600);
    expect(() => readSandboxedSecretFile(ext, [sandboxRoot])).toThrow(SecretSandboxError);
    expect(() => readSandboxedSecretFile("/etc/passwd", [sandboxRoot])).toThrow(SecretSandboxError);
    expect(() =>
      readSandboxedSecretFile(join(sandboxRoot, "..", "..", "etc", "passwd"), [sandboxRoot])
    ).toThrow(SecretSandboxError);
    expect(() => readSandboxedSecretFile(join(homedir(), ".ssh", "id_rsa"), [sandboxRoot])).toThrow(
      SecretSandboxError
    );
  });

  test("rejects oversized (>4096 bytes) and empty files", () => {
    const big = join(sandboxRoot, "big.txt");
    writeFileSync(big, "A".repeat(5000), { mode: 0o600 });
    chmodSync(big, 0o600);
    expect(() => readSandboxedSecretFile(big, [sandboxRoot])).toThrow(SecretSandboxError);

    const empty = join(sandboxRoot, "empty.txt");
    writeFileSync(empty, "", { mode: 0o600 });
    chmodSync(empty, 0o600);
    expect(() => readSandboxedSecretFile(empty, [sandboxRoot])).toThrow(SecretSandboxError);
  });

  test("SecretRedactor scrubs raw, URL-encoded, and JSON-escaped secret values", () => {
    const redactor = new SecretRedactor();
    const secret = 'P@ss/w0rd"123';
    redactor.add(secret);

    const sample = `typed ${secret}, url=${encodeURIComponent(secret)}, json=${JSON.stringify(secret)}`;
    const scrubbed = redactor.redact(sample);
    expect(scrubbed).not.toContain("P@ss");
    expect(scrubbed).not.toContain("w0rd");
    expect(scrubbed).toContain("[REDACTED_SECRET]");
  });

  test("validateOutputPath blocks writes outside allowed output dirs and symlinks", () => {
    expect(() => validateOutputPath(join(homedir(), ".bashrc"), [sandboxRoot])).toThrow();
    expect(() => validateOutputPath("/etc/cron.d/pwn", [sandboxRoot])).toThrow();
    const ok = validateOutputPath(join(sandboxRoot, "shot.jpg"), [sandboxRoot]);
    expect(ok).toBe(join(sandboxRoot, "shot.jpg"));
  });

  test("assertSafeNavigationUrl allows http/https/about:blank/data and blocks file:// and chrome://", () => {
    expect(assertSafeNavigationUrl("https://example.com/a?b=1")).toBe("https://example.com/a?b=1");
    expect(assertSafeNavigationUrl("http://127.0.0.1:8080")).toBe("http://127.0.0.1:8080/");
    expect(assertSafeNavigationUrl("about:blank")).toBe("about:blank");
    expect(assertSafeNavigationUrl("data:text/html,<h1>Hi</h1>")).toContain("data:text/html");

    expect(() => assertSafeNavigationUrl("file:///etc/passwd")).toThrow();
    expect(() => assertSafeNavigationUrl("chrome://settings")).toThrow();
    expect(() => assertSafeNavigationUrl("chrome-extension://abc/page.html")).toThrow();
    expect(() => assertSafeNavigationUrl("javascript:alert(1)")).toThrow();
    expect(() => assertSafeNavigationUrl("about:config")).toThrow();
  });

  test("safeCompileRegex rejects catastrophic nested quantifiers and oversized patterns", () => {
    expect(safeCompileRegex("/v1/search|items", "i").test("/v1/search")).toBe(true);
    expect(() => safeCompileRegex("(a+)+$", "i")).toThrow();
    expect(() => safeCompileRegex("a".repeat(300), "i")).toThrow();
    expect(() => safeCompileRegex("[unclosed", "i")).toThrow();
  });
});
