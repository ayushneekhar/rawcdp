import type { TabController } from "../browser/tab.ts";
import type { CdpSession } from "../cdp/client.ts";
import { dispatchClick } from "../cdp/input.ts";
import { ensureActionable } from "./actionability.ts";
import { extractPageSnapshot } from "./extractor.ts";
import { resolveTarget, type ResolvedTarget, type TargetSpec } from "./resolver.ts";

interface UploadNode {
  backendNodeId: number;
  localName: string;
  attributes?: string[];
}

async function lookup(tab: TabController, target: ResolvedTarget): Promise<UploadNode | undefined> {
  const { session, cssPath, backendNodeId } = target;
  const describe = async (id: Record<string, unknown>) =>
    (await session.send<{ node: UploadNode }>("DOM.describeNode", { ...id, depth: 0 })).node;
  if (backendNodeId) return describe({ backendNodeId });
  if (!cssPath) return;

  // DOM.getDocument always starts at the session root, even for a local subframe.
  const frame = tab.getChildFrame(target.frameIndex);
  if (target.frameIndex && !frame) throw new Error(`Frame @f${target.frameIndex} detached`);
  if (frame?.localChild || cssPath.includes(" >>> ")) {
    const contextId = await target.isolated.getContextId();
    const { result, exceptionDetails } = await session.send<{
      result: { objectId?: string }; exceptionDetails?: unknown;
    }>("Runtime.evaluate", {
      contextId,
      expression: `(() => {
        let root = document, el;
        for (const selector of ${JSON.stringify(cssPath.split(" >>> "))}) {
          el = root?.querySelector(selector);
          if (!el) return null;
          root = el.shadowRoot;
        }
        return el;
      })()`,
    });
    if (exceptionDetails) throw new Error(`Invalid upload selector: ${cssPath}`);
    const objectId = result.objectId;
    if (!objectId) return;
    try {
      return await describe({ objectId });
    } finally {
      await session.send("Runtime.releaseObject", { objectId }, 3000).catch(() => {});
    }
  }

  const { root } = await session.send<{ root: { nodeId: number } }>("DOM.getDocument", { depth: 0 });
  const { nodeId } = await session.send<{ nodeId: number }>("DOM.querySelector", {
    nodeId: root.nodeId, selector: cssPath,
  });
  if (nodeId) return describe({ nodeId });
}

async function resolveUpload(tab: TabController, spec: TargetSpec) {
  const target = await resolveTarget(tab, spec);
  const node = await lookup(tab, target);
  if (node) return { target, node };

  // Only free CSS locators can search other documents. A stale ref must never
  // send the user's files to a different frame with a similar CSS path.
  const css = typeof spec === "string" ? !spec.trim().startsWith("@") : !!spec.css;
  if (css) {
    const frames = await tab.childFrames();
    const matches = await Promise.all(frames.map(async (frame) => {
      const candidate = { ...target, ...frame };
      try {
        const match = await lookup(tab, candidate);
        if (match) return { target: candidate, node: match };
      } catch (err) {
        if (tab.getChildFrame(frame.frameIndex)) throw err;
      }
    }));
    const hits = matches.filter((hit) => hit !== undefined);
    if (hits.length > 1) throw new Error("Upload selector matches multiple frames. Specify an exact frame ref.");
    if (hits[0]) return hits[0];

    // A lazy picker has no <input> until its button is clicked. Only infer
    // a trigger for a generic file selector, and require an unambiguous match.
    const generic = /^input\s*\[\s*type\s*=\s*["']?file["']?\s*\]$/i.test(target.cssPath!);
    if (generic || typeof spec === "string") {
      const { snapshot } = await extractPageSnapshot(tab, { scope: "full" });
      const buttons = snapshot.elements.filter((el) =>
        el.role === "button" && !el.disabled && (generic
          ? /^(browse|choose files?|select files?)(…|\.\.\.)?$/i.test(el.name)
          : el.name.toLowerCase() === target.cssPath!.toLowerCase())
      );
      if (buttons.length > 1) throw new Error("Multiple upload buttons found. Specify an exact frame ref.");
      if (buttons[0]) {
        const trigger = await resolveTarget(tab, buttons[0].ref);
        const button = await lookup(tab, trigger);
        if (button) return { target: trigger, node: button };
      }
    }
  }
  throw new Error(`Could not resolve file input or chooser for ${target.label}. Specify the Browse button ref.`);
}

export async function interceptChooser(
  session: CdpSession, frameId: string, click: () => Promise<unknown>, timeoutMs = 5000
): Promise<number> {
  let finish!: (id?: number) => void;
  const opened = new Promise<number | undefined>((resolve) => { finish = resolve; });
  let armed = false;
  const off = session.on("Page.fileChooserOpened", (event) => {
    if (!armed || event.frameId !== frameId) return;
    finish(typeof event.backendNodeId === "number" ? event.backendNodeId : undefined);
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await session.send("Page.setInterceptFileChooserDialog", { enabled: true }, 3000);
    armed = true;
    await click();
    timer = setTimeout(() => finish(undefined), timeoutMs);
    const id = await opened;
    if (!id) throw new Error("No file input chooser opened for the selected trigger");
    return id;
  } finally {
    clearTimeout(timer);
    off();
    await session.send("Page.setInterceptFileChooserDialog", { enabled: false }, 3000).catch(() => {});
  }
}

export async function uploadFiles(tab: TabController, spec: TargetSpec, files: string[]): Promise<string> {
  const { target, node } = await resolveUpload(tab, spec);
  const attrs = node.attributes ?? [];
  const typeIndex = attrs.findIndex((key, i) => i % 2 === 0 && key === "type");
  const inputType = typeIndex < 0 ? "" : attrs[typeIndex + 1]?.toLowerCase();
  const isFile = node.localName === "input" && inputType === "file";
  let backendNodeId = node.backendNodeId;
  if (!isFile) {
    if (node.localName === "input" && inputType !== "button") {
      throw new Error(`${target.label} is not a file input or button`);
    }
    const point = await ensureActionable(tab, spec, { resolved: target });
    const frameId = await target.isolated.getMainFrameId();
    backendNodeId = await interceptChooser(target.session, frameId, () =>
      dispatchClick(target.session, point.x, point.y)
    );
  }
  await target.session.send("DOM.setFileInputFiles", { backendNodeId, files });
  return target.label;
}
