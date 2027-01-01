import { afterAll, describe, expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { join } from "node:path";
import type { TabController } from "../src/browser/tab.ts";
import { normalizeToolResult, runCli } from "../src/cli/cli.ts";
import {
  DisabledElementError,
  ensureActionable,
  OcclusionError,
  StaleRefError,
} from "../src/page/actionability.ts";
import type { ExtractedElement } from "../src/page/diff.ts";

interface FakeTabHarness {
  tab: TabController;
  setSnapshotElements: (els: ExtractedElement[]) => void;
  setGateHandler: (fn: (expr: string, callIndex: number) => unknown) => void;
  gateCallCount: () => number;
}

function makeElement(overrides: Partial<ExtractedElement> & { ref: string; name: string }): ExtractedElement {
  return {
    frameIndex: 0,
    tag: "button",
    role: "button",
    cssPath: `#btn-${overrides.ref.slice(1)}`,
    rect: { x: 10, y: 10, width: 100, height: 32 },
    ...overrides,
  };
}

function createFakeTab(initialElements: ExtractedElement[]): FakeTabHarness {
  let snapshotElements = initialElements;
  let gateCalls = 0;
  let gateHandler: (expr: string, callIndex: number) => unknown = () => ({
    ok: true,
    box: { x: 10, y: 10, width: 100, height: 32 },
    point: { x: 60, y: 26 },
  });

  const refMap = new Map<string, ExtractedElement>();
  const syncRefs = (els: ExtractedElement[]) => {
    refMap.clear();
    for (const el of els) refMap.set(el.ref, el);
  };
  syncRefs(initialElements);

  const tab = {
    sessionId: "sess-1",
    targetId: "tab-1",
    url: "http://127.0.0.1/test",
    title: "Test",
    refMap,
    session: {
      send: async () => ({}),
    },
    isolated: {
      evaluate: async <T>(expr: string): Promise<T> => {
        // Detect extractPageSnapshot walker vs ensureActionable gate
        if (expr.includes("hasClosedShadowCandidates")) {
          return {
            url: "http://127.0.0.1/test",
            title: "Test",
            scopeUsed: "main",
            collapsedSummary: [],
            headings: [],
            alerts: [],
            bodySnippet: "",
            hasClosedShadowCandidates: false,
            elements: snapshotElements.map((el) => ({
              tag: el.tag,
              role: el.role,
              name: el.name,
              placeholder: el.placeholder,
              label: el.label,
              href: el.href,
              type: el.type,
              cssPath: el.cssPath ?? "",
              rect: el.rect,
            })),
          } as T;
        }
        gateCalls++;
        return gateHandler(expr, gateCalls) as T;
      },
    },
    childFrames: async () => [],
    getChildFrame: () => undefined,
    updateSnapshot: (snap: { elements: ExtractedElement[] }) => {
      syncRefs(snap.elements);
    },
    webMcpTools: new Map(),
  } as unknown as TabController;

  return {
    tab,
    setSnapshotElements: (els) => {
      snapshotElements = els;
    },
    setGateHandler: (fn) => {
      gateHandler = fn;
    },
    gateCallCount: () => gateCalls,
  };
}

describe("Actionability Recovery (Occlusion, Detached DOM, Disabled Controls)", () => {
  test("occlusion retries once after layout settle and succeeds if transient overlay clears", async () => {
    const signIn = makeElement({ ref: "@e1", name: "Sign In", cssPath: "#sign-in" });
    const h = createFakeTab([signIn]);
    h.setGateHandler((_expr, call) => {
      if (call === 1) {
        return {
          ok: false,
          reason: "occluded",
          box: { x: 20, y: 40, width: 120, height: 36 },
          occludedBy: {
            tag: "div",
            role: "banner",
            id: "sticky-header",
            classes: ["top-nav"],
            text: "Announcement",
            cssPath: "#sticky-header",
            position: "sticky",
            rect: { top: 0, bottom: 60, left: 0, right: 1200, width: 1200, height: 60 },
            viewport: { width: 1200, height: 800 },
          },
        };
      }
      return {
        ok: true,
        box: { x: 20, y: 120, width: 120, height: 36 },
        point: { x: 80, y: 138 },
      };
    });

    const pt = await ensureActionable(h.tab, "@e1", { timeoutMs: 2000 });
    expect(h.gateCallCount()).toBe(2);
    expect(pt.resolved.ref).toBe("@e1");
    expect(pt.box.y).toBe(120);
  });

  test("persistent occlusion identifies exact blocker, topmost dialog refs, and suppresses target self-ref", async () => {
    const targetBtn = makeElement({ ref: "@e1", name: "Sign In", cssPath: "#sign-in" });
    const closeBtn = makeElement({ ref: "@e2", name: "Dismiss Modal", cssPath: "#modal-close" });
    const h = createFakeTab([targetBtn, closeBtn]);

    h.setGateHandler(() => ({
      ok: false,
      reason: "occluded",
      box: { x: 20, y: 200, width: 120, height: 36 },
      occludedBy: {
        tag: "div",
        role: "dialog",
        id: "promo-overlay",
        classes: ["modal", "fade-in"],
        // Blocker text matches the target's own text ("Sign In") — must NOT falsely tag [@e1]!
        text: "Sign In",
        cssPath: "#promo-overlay",
        position: "fixed",
        rect: { top: 100, bottom: 500, left: 100, right: 600, width: 500, height: 400 },
        viewport: { width: 1200, height: 800 },
        dialog: {
          tag: "div",
          role: "dialog",
          id: "promo-overlay",
          classes: ["modal", "fade-in"],
          label: "Complete Profile",
          controls: [{ cssPath: "#modal-close", role: "button", name: "Dismiss Modal" }],
        },
      },
    }));

    let caught: unknown;
    try {
      await ensureActionable(h.tab, "@e1", { timeoutMs: 2000 });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(OcclusionError);
    const err = caught as OcclusionError;
    expect(h.gateCallCount()).toBe(2); // initial check + 1 settle retry
    expect(err.message).toContain("<div#promo-overlay.modal.fade-in role=\"dialog\">");
    expect(err.message).toContain('topmost dialog: <div#promo-overlay.modal.fade-in role="dialog"> "Complete Profile"');
    expect(err.message).toContain('@e2 button "Dismiss Modal"');
    // Must NOT misattribute the target's own ref @e1 as the blocker ref!
    expect(err.details?.blockerRef).toBeUndefined();
    expect(err.message).not.toContain("[@e1]");
  });

  test("offscreen target never reports 'occluded by unknown'", async () => {
    const btn = makeElement({ ref: "@e1", name: "Footer Link", cssPath: "#footer-link" });
    const h = createFakeTab([btn]);
    h.setGateHandler(() => ({
      ok: false,
      reason: "offscreen",
      box: { x: 20, y: 1500, width: 100, height: 30 },
      offscreenInfo: { x: 20, y: 1500, width: 100, height: 30, vw: 1280, vh: 720 },
    }));

    await expect(ensureActionable(h.tab, "@e1", { timeoutMs: 350 })).rejects.toThrow(
      /outside viewport/
    );
    await expect(ensureActionable(h.tab, "@e1", { timeoutMs: 250 })).rejects.not.toThrow(
      /occluded by unknown/
    );
  });

  test("detached @eN ref automatically re-resolves once via stored role/name metadata", async () => {
    const oldBtn = makeElement({ ref: "@e2", name: "Continue", cssPath: "div > button:nth-of-type(2)" });
    const h = createFakeTab([
      makeElement({ ref: "@e1", name: "Back", cssPath: "#back" }),
      oldBtn,
    ]);

    // After React re-render, the button moved to a new cssPath and new ref index (@e3)
    const newBtn = makeElement({ ref: "@e3", name: "Continue", cssPath: "section > button.primary" });
    h.setSnapshotElements([
      makeElement({ ref: "@e1", name: "Back", cssPath: "#back" }),
      makeElement({ ref: "@e2", name: "Promo Banner", cssPath: "#promo" }),
      newBtn,
    ]);

    h.setGateHandler((expr) => {
      if (expr.includes(JSON.stringify("div > button:nth-of-type(2)"))) {
        return { ok: false, reason: "Element not attached in DOM", detached: true };
      }
      if (expr.includes(JSON.stringify("section > button.primary"))) {
        return {
          ok: true,
          box: { x: 100, y: 200, width: 110, height: 36 },
          point: { x: 155, y: 218 },
        };
      }
      throw new Error(`Unexpected selector queried: ${expr.slice(0, 120)}`);
    });

    const pt = await ensureActionable(h.tab, "@e2", { timeoutMs: 2000 });
    expect(pt.resolved.cssPath).toBe("section > button.primary");
    expect(pt.resolved.ref).toBe("@e3");
    expect(pt.resolved.element?.name).toBe("Continue");
  });

  test("detached @eN ref returns ambiguous candidates instead of guessing", async () => {
    const oldDel = makeElement({ ref: "@e2", name: "Delete", cssPath: "#row-1 > button" });
    const h = createFakeTab([oldDel]);

    h.setSnapshotElements([
      makeElement({ ref: "@e1", name: "Delete", cssPath: "#row-a > button" }),
      makeElement({ ref: "@e2", name: "Delete", cssPath: "#row-b > button" }),
    ]);

    h.setGateHandler(() => ({ ok: false, reason: "Element not attached in DOM", detached: true }));

    let caught: unknown;
    try {
      await ensureActionable(h.tab, "@e2", { timeoutMs: 2000 });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(StaleRefError);
    const err = caught as StaleRefError;
    expect(err.message).toContain("Stale ref @e2");
    expect(err.message).toContain("2 matching candidates");
    expect(err.message).toContain('@e1 button "Delete"');
    expect(err.message).toContain('@e2 button "Delete"');
  });

  test("detached @eN ref that vanished fails with StaleRefError and never clicks renumbered unrelated ref", async () => {
    const oldSignIn = makeElement({ ref: "@e2", name: "Sign In", cssPath: "#old-sign-in" });
    const h = createFakeTab([
      makeElement({ ref: "@e1", name: "Home", cssPath: "#home" }),
      oldSignIn,
    ]);

    // After page update, Sign In vanished and @e2 is now an unrelated dangerous button!
    h.setSnapshotElements([
      makeElement({ ref: "@e1", name: "Home", cssPath: "#home" }),
      makeElement({ ref: "@e2", name: "Delete Account", cssPath: "#danger-delete" }),
    ]);

    const queriedSelectors: string[] = [];
    h.setGateHandler((expr) => {
      if (expr.includes("#danger-delete")) {
        queriedSelectors.push("#danger-delete");
        return {
          ok: true,
          box: { x: 10, y: 10, width: 100, height: 32 },
          point: { x: 60, y: 26 },
        };
      }
      return { ok: false, reason: "Element not attached in DOM", detached: true };
    });

    let caught: unknown;
    try {
      await ensureActionable(h.tab, "@e2", { timeoutMs: 2000 });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(StaleRefError);
    expect((caught as Error).message).toContain("Stale ref @e2");
    expect((caught as Error).message).toContain("browser_inspect");
    expect(queriedSelectors).toEqual([]);
  });

  test("disabled control waits briefly and succeeds when enabled during settle window", async () => {
    const submit = makeElement({ ref: "@e1", name: "Submit", cssPath: "#submit" });
    const h = createFakeTab([submit]);

    h.setGateHandler((_expr, call) => {
      if (call <= 2) {
        return {
          ok: false,
          reason: "Element is disabled",
          disabledInfo: { kind: "disabled", hints: ['Required empty: "Email"'] },
        };
      }
      return {
        ok: true,
        box: { x: 10, y: 10, width: 100, height: 32 },
        point: { x: 60, y: 26 },
      };
    });

    const pt = await ensureActionable(h.tab, "@e1", { timeoutMs: 2000, disabledTimeoutMs: 600 });
    expect(h.gateCallCount()).toBe(3);
    expect(pt.resolved.ref).toBe("@e1");
  });

  test("persistently disabled control throws DisabledElementError with validation hints", async () => {
    const submit = makeElement({ ref: "@e1", name: "Submit", cssPath: "#submit" });
    const h = createFakeTab([submit]);

    h.setGateHandler(() => ({
      ok: false,
      reason: "Element is disabled",
      disabledInfo: {
        kind: 'aria-disabled="true"',
        hints: ["Enter a valid email address", 'Required unchecked: "Accept Terms"'],
      },
    }));

    let caught: unknown;
    try {
      await ensureActionable(h.tab, "@e1", { timeoutMs: 1500, disabledTimeoutMs: 220 });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(DisabledElementError);
    const err = caught as DisabledElementError;
    expect(err.message).toContain("Element is disabled");
    expect(err.message).toContain('aria-disabled="true"');
    expect(err.message).toContain("Enter a valid email address");
    expect(err.message).toContain('Required unchecked: "Accept Terms"');
  });
});

describe("CLI Error Normalization & Non-Zero Exit Codes", () => {
  let mockDaemon: ReturnType<typeof Bun.serve> | undefined;
  const MOCK_TOKEN = "cli-exit-test-token-0123456789abcdef";

  afterAll(() => {
    mockDaemon?.stop(true);
  });

  test("normalizeToolResult flags isError, is_error, ok:false, error field, and ERROR: prefix", () => {
    expect(normalizeToolResult({ text: "OK [1/1]", isError: false }).isError).toBeUndefined();
    expect(normalizeToolResult({ text: "ERROR: occluded", isError: true }).isError).toBe(true);
    expect(normalizeToolResult({ text: "failed", is_error: true }).isError).toBe(true);
    expect(normalizeToolResult({ text: "failed", ok: false }).isError).toBe(true);
    expect(normalizeToolResult({ error: "boom" }).isError).toBe(true);
    expect(normalizeToolResult({ text: "ERROR: Target @e2 is occluded" }).isError).toBe(true);
    expect(normalizeToolResult({ text: "ERROR [step 2/3]: Element is disabled" }).isError).toBe(true);
  });

  test("runCli and rawcdp/hp subprocess exit non-zero when daemon returns Helium error, and 0 on success", async () => {
    mockDaemon = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      async fetch(req) {
        const u = new URL(req.url);
        if (u.pathname === "/health") {
          return Response.json({ ok: true, service: "rawcdp", running: true });
        }
        if (u.pathname === "/api/tool") {
          const body = (await req.json()) as {
            name: string;
            arguments: { steps?: Array<{ op: string; target?: string }> };
          };
          const target = body.arguments?.steps?.[0]?.target;
          if (target === "@e_fail") {
            return Response.json({
              text: 'ERROR: Target @e_fail button "Sign In" is occluded by <div#modal>',
              isError: true,
            });
          }
          if (target === "@e_error_text_only") {
            return Response.json({
              text: "ERROR: Timed out after 5000ms waiting for \"@e2\": Element not attached in DOM",
            });
          }
          return Response.json({ text: "OK [1/1] click @e_ok (12ms)" });
        }
        return new Response("Not Found", { status: 404 });
      },
    });

    const baseArgs = [
      "--host",
      "127.0.0.1",
      "--port",
      String(mockDaemon.port),
      "--token",
      MOCK_TOKEN,
      "--no-auto-daemon",
    ];

    expect(await runCli(["click", "@e_fail", ...baseArgs])).toBe(1);
    expect(await runCli(["click", "@e_error_text_only", ...baseArgs])).toBe(1);
    expect(await runCli(["click", "@e_ok", ...baseArgs])).toBe(0);
    expect(await runCli(["act", "not-valid-json", ...baseArgs])).toBe(1);

    // Spawn real CLI process (same entrypoint as `hp` wrapper) and assert process exit code!
    const runSubprocess = async (cliArgs: string[]) => {
      const proc = spawn(
        process.execPath,
        [join(import.meta.dir, "..", "src", "main.ts"), ...cliArgs],
        { stdio: ["ignore", "pipe", "pipe"] }
      );
      let stdout = "";
      let stderr = "";
      proc.stdout.on("data", (d: Buffer) => {
        stdout += d.toString("utf8");
      });
      proc.stderr.on("data", (d: Buffer) => {
        stderr += d.toString("utf8");
      });
      const code = await new Promise<number | null>((resolve) => proc.once("exit", resolve));
      return { code, stdout, stderr };
    };

    const failRun = await runSubprocess(["click", "@e_fail", ...baseArgs]);
    expect(failRun.code).toBe(1);
    expect(failRun.stdout).toContain("occluded");

    const okRun = await runSubprocess(["click", "@e_ok", ...baseArgs]);
    expect(okRun.code).toBe(0);
    expect(okRun.stdout).toContain("OK [1/1]");
  });
});
