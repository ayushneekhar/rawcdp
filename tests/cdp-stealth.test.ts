import { describe, expect, test } from "bun:test";
import { PassThrough } from "node:stream";
import { CdpClient, StealthViolationError } from "../src/cdp/client.ts";
import { IsolatedWorldManager } from "../src/cdp/isolated-eval.ts";
import { MockTransport, PipeTransport } from "../src/cdp/transport.ts";

describe("CDP Stealth Invariant (ZERO Runtime.enable)", () => {
  test("hard-throws StealthViolationError if Runtime.enable is ever attempted", async () => {
    const transport = new MockTransport(() => ({}));
    const client = new CdpClient(transport);

    expect(() => client.send("Runtime.enable")).toThrow(StealthViolationError);
    expect(() => client.send("runtime.enable")).toThrow(StealthViolationError);
    expect(() => client.send("  Runtime.enable  ")).toThrow(StealthViolationError);

    // Zero frames sent over wire!
    expect(transport.sentFrames.length).toBe(0);
    expect(client.stats.runtimeEnableAttempts).toBe(3);

    // Session-scoped send is equally blocked
    const sess = client.session("sess-1");
    expect(() => sess.send("Runtime.enable")).toThrow(StealthViolationError);
    expect(transport.sentFrames.length).toBe(0);
  });

  test("IsolatedWorldManager evaluates JS using Page.createIsolatedWorld + Runtime.evaluate(contextId) with 0 Runtime.enable", async () => {
    const transport = new MockTransport((frame) => {
      if (frame.method === "Page.getFrameTree") {
        return { frameTree: { frame: { id: "F1" } } };
      }
      if (frame.method === "Page.createIsolatedWorld") {
        return { executionContextId: 42 };
      }
      if (frame.method === "Runtime.evaluate") {
        expect(frame.params?.contextId).toBe(42);
        return { result: { type: "number", value: 123 } };
      }
      return {};
    });

    const client = new CdpClient(transport);
    const session = client.session("S1");
    const iso = new IsolatedWorldManager(session);

    const val1 = await iso.evaluate<number>("120 + 3");
    expect(val1).toBe(123);

    // Second eval reuses cached executionContextId (no second createIsolatedWorld round-trip!)
    const val2 = await iso.evaluate<number>("120 + 3");
    expect(val2).toBe(123);

    const methods = transport.sentFrames.map((f) => f.method);
    expect(methods).not.toContain("Runtime.enable");
    expect(methods.filter((m) => m === "Page.createIsolatedWorld").length).toBe(1);

    // Navigation invalidates cache cleanly
    transport.emitEvent("Page.frameNavigated", { frame: { id: "F1", url: "https://example.com" } }, "S1");
    await iso.evaluate<number>("120 + 3");
    expect(
      transport.sentFrames.filter((f) => f.method === "Page.createIsolatedWorld").length
    ).toBe(2);

    iso.dispose();
  });

  test("PipeTransport handles NUL-delimited multi-chunk and coalesced frames with zero data loss", () => {
    const writer = new PassThrough();
    const reader = new PassThrough();
    const pipe = new PipeTransport(writer, reader);

    const received: string[] = [];
    pipe.onMessage((raw) => received.push(raw));

    // Coalesced frames in one chunk + frame split across 3 chunks
    const m1 = JSON.stringify({ id: 1, result: { ok: true } });
    const m2 = JSON.stringify({ id: 2, result: { big: "x".repeat(5000) } });
    const m3 = JSON.stringify({ method: "Page.loadEventFired", params: {} });

    reader.write(Buffer.from(`${m1}\0${m2.slice(0, 200)}`));
    reader.write(Buffer.from(m2.slice(200, 3000)));
    reader.write(Buffer.from(`${m2.slice(3000)}\0${m3}\0`));

    expect(received).toEqual([m1, m2, m3]);

    // Outbound send appends NUL byte
    const outbound: Buffer[] = [];
    writer.on("data", (d: Buffer) => outbound.push(d));
    pipe.send('{"id":9,"method":"Browser.getVersion"}');
    const fullOut = Buffer.concat(outbound);
    expect(fullOut[fullOut.length - 1]).toBe(0);
    expect(fullOut.subarray(0, -1).toString("utf8")).toBe('{"id":9,"method":"Browser.getVersion"}');

    pipe.close();
  });
});
