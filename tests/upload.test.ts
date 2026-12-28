import { describe, expect, test } from "bun:test";
import { TabController } from "../src/browser/tab.ts";
import { CdpClient } from "../src/cdp/client.ts";
import { MockTransport } from "../src/cdp/transport.ts";
import { interceptChooser, uploadFiles } from "../src/page/upload.ts";

describe("File chooser interception", () => {
  test("captures events during click only in the selected frame and session", async () => {
    const transport = new MockTransport(() => ({}));
    const client = new CdpClient(transport);
    const id = await interceptChooser(client.session("picker"), "child", async () => {
      expect(transport.sentFrames.at(-1)).toMatchObject({
        method: "Page.setInterceptFileChooserDialog", sessionId: "picker", params: { enabled: true },
      });
      const emit = (sid: string, frameId: string, backendNodeId: number) =>
        transport.emitEvent("Page.fileChooserOpened", { frameId, backendNodeId }, sid);
      emit("other-tab", "child", 11);
      emit("picker", "sibling", 22);
      emit("picker", "child", 33);
      emit("picker", "child", 44);
    }, 100);
    expect(id).toBe(33);
    expect(transport.sentFrames.at(-1)).toMatchObject({
      method: "Page.setInterceptFileChooserDialog", sessionId: "picker", params: { enabled: false },
    });
    expect(client.stats.runtimeEnableAttempts).toBe(0);
  });

  for (const failure of ["timeout", "click", "missing node", "enable"]) {
    test(`disarms interception on ${failure} failure`, async () => {
      const transport = new MockTransport(async ({ params }) => {
        if (failure === "enable" && params?.enabled) throw new Error("unsupported");
        return {};
      });
      const session = new CdpClient(transport).session("child");
      await expect(interceptChooser(session, "F", async () => {
        if (failure === "click") throw new Error("click failed");
        if (failure === "missing node") transport.emitEvent("Page.fileChooserOpened", { frameId: "F" }, "child");
      }, 20)).rejects.toThrow();
      expect(transport.sentFrames.map((f) => f.params)).toEqual([{ enabled: true }, { enabled: false }]);
    });
  }
});

describe("Frame routing", () => {
  test("nested attachments, tab isolation, local frame lifetime and recursive cleanup", async () => {
    const transport = new MockTransport(({ method, sessionId }) => {
      if (method === "Page.getFrameTree") {
        return { frameTree: {
          frame: { id: sessionId },
          childFrames: sessionId === "nested" ? [{ frame: { id: "inner", url: "about:blank" } }] : [],
        } };
      }
      return {};
    });
    const client = new CdpClient(transport);
    const tab = new TabController(client, "T", "top", true);
    await tab.init();
    const attach = (parent: string, id: string) => transport.emitEvent("Target.attachedToTarget", {
      sessionId: id, targetInfo: { type: "iframe", targetId: id, url: "" },
    }, parent);
    attach("other-tab", "foreign");
    attach("top", "picker");
    attach("picker", "nested");
    const frames = await tab.childFrames();
    expect(frames.map((f) => f.frameId)).toEqual(["picker", "nested", "inner"]);
    expect(transport.sentFrames.filter((f) => f.method === "Target.setAutoAttach")
      .map((f) => f.sessionId)).toEqual(["top", "picker", "nested"]);
    transport.emitEvent("Target.detachedFromTarget", { sessionId: "picker" }, "top");
    attach("nested", "zombie");
    expect(await tab.childFrames()).toEqual([]);
    expect(client.stats.runtimeEnableAttempts).toBe(0);
    tab.dispose();
  });

  test("direct CSS resolves a main-frame input without clicking or arming a chooser", async () => {
    const transport = new MockTransport(({ method }) => {
      if (method === "DOM.getDocument") return { root: { nodeId: 1 } };
      if (method === "DOM.querySelector") return { nodeId: 2 };
      if (method === "DOM.describeNode") return {
        node: { backendNodeId: 9, localName: "input", attributes: ["id", "type", "type", "FILE"] },
      };
      return {};
    });
    const tab = new TabController(new CdpClient(transport), "T", "top", true);
    await uploadFiles(tab, { css: "#attachment" }, ["/tmp/test.txt"]);
    expect(transport.sentFrames.map((f) => f.method)).toEqual([
      "DOM.getDocument", "DOM.querySelector", "DOM.describeNode", "DOM.setFileInputFiles",
    ]);
    expect(transport.sentFrames.at(-1)).toMatchObject({
      sessionId: "top", params: { files: ["/tmp/test.txt"], backendNodeId: 9 },
    });
    tab.dispose();
  });
});
