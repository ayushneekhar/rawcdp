import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { buildLaunchArgs, inferBrowserKind } from "../src/browser-detect.ts";
import { isLoopbackHost, resolveConfig } from "../src/config.ts";

describe("Browser Detection, Flags & Open-Source Hygiene", () => {
  test("infers browser kinds accurately across Linux & macOS paths", () => {
    expect(inferBrowserKind("/opt/helium/helium")).toBe("helium");
    expect(inferBrowserKind("/Applications/Helium.app/Contents/MacOS/Helium")).toBe("helium");
    expect(inferBrowserKind("/usr/bin/google-chrome-stable")).toBe("chrome");
    expect(inferBrowserKind("/usr/bin/chromium")).toBe("chromium");
    expect(inferBrowserKind("/usr/bin/brave-browser")).toBe("brave");
    expect(inferBrowserKind("/usr/bin/microsoft-edge")).toBe("edge");
  });

  test("buildLaunchArgs applies Helium anti-freeze, WebMCP, Wayland, pipe transport, and NEVER --enable-automation", () => {
    const cfg = resolveConfig({ userDataDir: "/tmp/test-prof", transport: "pipe", mode: "gui" }, false);
    const args = buildLaunchArgs({
      browser: { path: "/opt/helium/helium", kind: "helium", name: "Helium" },
      config: cfg,
      mode: "gui",
      transport: "pipe",
      waylandDisplay: "wayland-0",
      osPlatform: "linux",
    });

    expect(args).toContain("--remote-debugging-pipe");
    expect(args).toContain("--disable-blink-features=AutomationControlled");
    expect(args).toContain("--ozone-platform=wayland");
    expect(args).toContain("--process-per-site");
    expect(args).toContain("--disable-features=InfiniteTabsFreezing");
    expect(args).toContain("--enable-features=WebMCP");
    expect(args).not.toContain("--enable-automation");
    expect(args.some((a) => a.startsWith("--remote-debugging-port="))).toBe(false);
  });

  test("buildLaunchArgs supports HeliumNoise escape hatch and headless WS fallback", () => {
    const cfg = resolveConfig(
      { userDataDir: "/tmp/test-prof", disableHeliumNoise: true, transport: "ws", wsPort: 19222 },
      false
    );
    const args = buildLaunchArgs({
      browser: { path: "/opt/helium/helium", kind: "helium", name: "Helium" },
      config: cfg,
      mode: "headless",
      transport: "ws",
      wsPort: 19222,
      waylandDisplay: "wayland-0",
      osPlatform: "linux",
    });

    expect(args).toContain("--headless=new");
    expect(args).toContain("--remote-debugging-port=19222");
    expect(args).toContain("--remote-debugging-address=127.0.0.1");
    expect(args).toContain("--disable-features=InfiniteTabsFreezing,HeliumNoise");
    expect(args).not.toContain("--ozone-platform=wayland");
  });

  test("config refuses non-loopback bind without allowRemote", () => {
    expect(isLoopbackHost("127.0.0.1")).toBe(true);
    expect(isLoopbackHost("localhost")).toBe(true);
    expect(isLoopbackHost("::1")).toBe(true);
    expect(isLoopbackHost("0.0.0.0")).toBe(false);
    expect(() => resolveConfig({ host: "0.0.0.0", allowRemote: false }, false)).toThrow();
  });

  test("zero hardcoded personal paths or tokens anywhere in src/ or examples/", () => {
    const repoRoot = resolve(import.meta.dir, "..");
    const forbidden = [/\/home\/[a-z0-9_-]+\//i, /\/Users\/[a-z0-9_-]+\//i, /helium-main/i];

    function scanDir(dir: string): string[] {
      const violations: string[] = [];
      for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        const st = statSync(full);
        if (st.isDirectory()) {
          violations.push(...scanDir(full));
        } else if (/\.(ts|js|service|json)$/.test(entry)) {
          const text = readFileSync(full, "utf8");
          for (const re of forbidden) {
            if (re.test(text)) {
              violations.push(`${full} matched ${re}`);
            }
          }
        }
      }
      return violations;
    }

    expect(scanDir(join(repoRoot, "src"))).toEqual([]);
    expect(scanDir(join(repoRoot, "examples"))).toEqual([]);
  });
});
