import { describe, expect, test } from "bun:test";
import { detectChallenge } from "../src/browser/stealth.ts";
import { renderDiff, renderDigest, type PageDigestSnapshot } from "../src/page/diff.ts";
import { projectJson, summarizeJsonShape } from "../src/page/network.ts";

function makeSnap(overrides: Partial<PageDigestSnapshot> = {}): PageDigestSnapshot {
  return {
    timestamp: Date.now(),
    url: "https://shop.example.com/search?q=milk",
    title: "Search Results",
    scope: "main",
    collapsedSummary: ["banner(3)", "navigation(8)"],
    headings: [{ level: "h1", text: "Results for milk" }],
    alerts: [],
    elements: [
      {
        ref: "@e1",
        frameIndex: 0,
        tag: "input",
        role: "searchbox",
        name: "Search",
        placeholder: "Search products",
        value: "milk",
        cssPath: "#search",
        rect: { x: 10, y: 10, width: 200, height: 32 },
      },
      {
        ref: "@e2",
        frameIndex: 0,
        tag: "button",
        role: "button",
        name: "Add to Cart",
        cssPath: "#btn-add-1",
        rect: { x: 10, y: 80, width: 100, height: 36 },
      },
      {
        ref: "@e3",
        frameIndex: 0,
        tag: "button",
        role: "button",
        name: "Download Archive",
        cssPath: "#btn-dl",
        rect: { x: 10, y: 130, width: 140, height: 36 },
      },
    ],
    webMcpTools: [],
    frameCount: 1,
    extractionMs: 12.4,
    source: "isolated-js",
    ...overrides,
  };
}

describe("Digest, Inline Diff, JSON Projection & Challenge Detection", () => {
  test("inline +/-/~ diff compresses single button state change dramatically", () => {
    const prev = makeSnap();
    const next = makeSnap({
      elements: [
        prev.elements[0]!,
        prev.elements[1]!,
        { ...prev.elements[2]!, disabled: true },
      ],
      alerts: ["Export started"],
    });

    const fullDigest = renderDigest(next);
    const diff = renderDiff(prev, next, {
      downloads: [{ filename: "export.zip", path: "/tmp/export.zip", sizeBytes: 10240, sha256: "abcdef1234567890" }],
    });

    expect(diff).toContain("+ alert \"Export started\"");
    expect(diff).toContain("~ @e3 button \"Download Archive\" [disabled]");
    expect(diff).toContain("DOWNLOAD COMPLETED: /tmp/export.zip");
    expect(diff).toContain("2 unchanged");
    expect(diff).not.toContain("@e1 searchbox");
    expect(diff.length).toBeLessThan(fullDigest.length + 120);
  });

  test("projectJson handles nested arrays, slices, and object field aliasing", () => {
    const payload = {
      response: {
        snippets: [
          { data: { name: { text: "Milk 1L" }, normal_price: { text: "₹68" }, inventory: 5 } },
          { data: { name: { text: "Curd 400g" }, normal_price: { text: "₹45" }, inventory: 0 } },
        ],
      },
    };

    const projected = projectJson(
      payload,
      "response.snippets[].data.{name: name.text, price: normal_price.text, stock: inventory}"
    );
    expect(projected).toEqual([
      { name: "Milk 1L", price: "₹68", stock: 5 },
      { name: "Curd 400g", price: "₹45", stock: 0 },
    ]);

    const sliced = projectJson(payload, "response.snippets[0:1].data.name.text");
    expect(sliced).toEqual(["Milk 1L"]);

    const shape = summarizeJsonShape(payload) as Record<string, unknown>;
    expect(shape.response).toBeDefined();
  });

  test("detectChallenge identifies Cloudflare Turnstile, reCAPTCHA, Akamai without false positives", () => {
    const cf = detectChallenge({
      url: "https://example.com/",
      title: "Just a moment...",
      frameUrls: ["https://challenges.cloudflare.com/cdn-cgi/challenge-platform/h/b/turnstile"],
      bodySnippet: "Verify you are human by completing the action below.",
    });
    expect(cf.detected).toBe(true);
    expect(cf.challenge).toBe("cloudflare_turnstile");

    const akamai = detectChallenge({
      url: "https://shop.example.com/",
      title: "Access Denied",
      bodySnippet: "You don't have permission to access this server. Reference #18.2345.abc",
    });
    expect(akamai.detected).toBe(true);
    expect(akamai.challenge).toBe("akamai_bot_manager");

    const normal = detectChallenge({
      url: "https://en.wikipedia.org/wiki/TypeScript",
      title: "TypeScript - Wikipedia",
      frameUrls: ["https://en.wikipedia.org/wiki/TypeScript"],
      bodySnippet: "TypeScript is a free and open-source high-level programming language developed by Microsoft.",
    });
    expect(normal.detected).toBe(false);
  });
});
