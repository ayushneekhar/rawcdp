import type { TabController } from "../browser/tab.ts";
import { jitterPointInRect, type RectBox } from "../cdp/input.ts";
import { resolveTarget, type ResolvedTarget, type TargetSpec } from "./resolver.ts";

export interface ActionablePoint {
  resolved: ResolvedTarget;
  focusedContentEditable?: boolean;
  box: RectBox;
  x: number;
  y: number;
}

export class OcclusionError extends Error {
  constructor(
    public readonly targetLabel: string,
    public readonly blockerDescription: string
  ) {
    super(`Target ${targetLabel} is occluded by ${blockerDescription}`);
    this.name = "OcclusionError";
  }
}

interface GateResult {
  ok: boolean;
  focusedContentEditable?: boolean;
  reason?: string;
  occludedBy?: { tag: string; role: string; text: string; cssPath: string };
  box?: RectBox;
  point?: { x: number; y: number };
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Playwright-grade Actionability Gate:
 * 1. Presence & visibility poll (50ms cadence up to timeoutMs)
 * 2. Scroll into center of viewport
 * 3. 2-rAF bounding-box stability check (<= 2px delta across frames)
 * 4. Enabled / editable check
 * 5. `document.elementsFromPoint()` occlusion check across center + 4 inset points,
 *    failing fast with exact blocking element identity if occluded!
 */
export async function ensureActionable(
  tab: TabController,
  target: TargetSpec,
  opts: {
    resolved?: ResolvedTarget;
    requireEditable?: boolean;
    timeoutMs?: number;
    checkOcclusion?: boolean;
  } = {}
): Promise<ActionablePoint> {
  const timeoutMs = opts.timeoutMs ?? 5000;
  const checkOcclusion = opts.checkOcclusion ?? true;
  const requireEditable = opts.requireEditable ?? false;
  const deadline = Date.now() + timeoutMs;

  let lastError = "Element not found";

  while (Date.now() < deadline) {
    let resolved: ResolvedTarget;
    try {
      resolved = opts.resolved ?? await resolveTarget(tab, target, { allowRefresh: true });
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      await sleep(80);
      continue;
    }

    // Closed-shadow / backendNodeId path (no CSS path available)
    if (!resolved.cssPath && resolved.backendNodeId) {
      try {
        await resolved.session
          .send("DOM.scrollIntoViewIfNeeded", { backendNodeId: resolved.backendNodeId }, 3000)
          .catch(() => {});
        const bm = await resolved.session.send<{ model?: { content?: number[] } }>(
          "DOM.getBoxModel",
          { backendNodeId: resolved.backendNodeId },
          3000
        );
        const q = bm.model?.content;
        if (q && q.length >= 8) {
          const x = Math.min(q[0]!, q[2]!, q[4]!, q[6]!);
          const y = Math.min(q[1]!, q[3]!, q[5]!, q[7]!);
          const width = Math.max(q[0]!, q[2]!, q[4]!, q[6]!) - x;
          const height = Math.max(q[1]!, q[3]!, q[5]!, q[7]!) - y;
          if (width >= 2 && height >= 2) {
            const box = { x, y, width, height };
            const pt = jitterPointInRect(box);
            return { resolved, box, x: pt.x, y: pt.y };
          }
        }
        lastError = `Element ${resolved.label} has zero bounding box`;
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
      }
      await sleep(60);
      continue;
    }

    if (!resolved.cssPath) {
      throw new Error(`Resolved target ${resolved.label} has neither cssPath nor backendNodeId`);
    }

    // Run scroll + 2-rAF stability + enabled + elementsFromPoint occlusion check inside isolated world
    const gate = await resolved.isolated.evaluate<GateResult>(
      `new Promise((resolve) => {
        const selector = ${JSON.stringify(resolved.cssPath)};
        const requireEditable = ${JSON.stringify(requireEditable)};
        const checkOcclusion = ${JSON.stringify(checkOcclusion)};

        function queryDeep(sel) {
          if (!sel.includes(" >>> ")) {
            try { return document.querySelector(sel); } catch { return null; }
          }
          const parts = sel.split(" >>> ");
          let root = document;
          let el = null;
          for (const part of parts) {
            try { el = root.querySelector(part.trim()); } catch { return null; }
            if (!el) return null;
            root = el.shadowRoot || el;
          }
          return el;
        }

        const el = queryDeep(selector);
        if (!el) return resolve({ ok: false, reason: "Element not attached in DOM" });

        if (typeof el.checkVisibility === "function") {
          try {
            if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) {
              return resolve({ ok: false, reason: "Element is not visible" });
            }
          } catch {}
        }

        if (el.disabled || el.getAttribute("aria-disabled") === "true") {
          return resolve({ ok: false, reason: "Element is disabled" });
        }

        if (requireEditable && el.readOnly) {
          return resolve({ ok: false, reason: "Element is read-only" });
        }

        try {
          el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
        } catch {}

        // 2-rAF stability check (<= 2px tolerance)
        requestAnimationFrame(() => {
          const r1 = el.getBoundingClientRect();
          if (r1.width < 2 || r1.height < 2) {
            return resolve({ ok: false, reason: "Element has zero size" });
          }
          requestAnimationFrame(() => {
            const r2 = el.getBoundingClientRect();
            const stable =
              Math.abs(r2.x - r1.x) <= 2 &&
              Math.abs(r2.y - r1.y) <= 2 &&
              Math.abs(r2.width - r1.width) <= 2 &&
              Math.abs(r2.height - r1.height) <= 2;

            if (!stable) {
              return resolve({ ok: false, reason: "Element is still animating / shifting" });
            }

            const box = {
              x: Math.round(r2.x),
              y: Math.round(r2.y),
              width: Math.round(r2.width),
              height: Math.round(r2.height),
            };

            const active = el.getRootNode().activeElement;
            const focusedContentEditable = requireEditable && el.isContentEditable &&
              (active === el || (active?.isContentEditable && active.contains(el) &&
                el.contains(document.getSelection()?.focusNode)));

            if (!checkOcclusion) {
              return resolve({
                ok: true,
                focusedContentEditable,
                box,
                point: { x: Math.round(r2.x + r2.width / 2), y: Math.round(r2.y + r2.height / 2) },
              });
            }

            // Test center + 4 inset points to survive minor edge overlap
            const insetX = Math.min(r2.width * 0.25, 10);
            const insetY = Math.min(r2.height * 0.25, 8);
            const candidates = [
              { x: r2.x + r2.width / 2, y: r2.y + r2.height / 2 },
              { x: r2.x + insetX, y: r2.y + insetY },
              { x: r2.x + r2.width - insetX, y: r2.y + insetY },
              { x: r2.x + insetX, y: r2.y + r2.height - insetY },
              { x: r2.x + r2.width - insetX, y: r2.y + r2.height - insetY },
            ];

            function isSameOrInside(topEl, targetEl) {
              if (!topEl) return false;
              if (topEl === targetEl) return true;
              if (targetEl.contains(topEl) || topEl.contains(targetEl)) {
                // Allow targetEl containing topEl (child span inside button)
                if (targetEl.contains(topEl)) return true;
                // Allow <label> wrapping an <input>
                if (topEl.tagName === "LABEL" && topEl.contains(targetEl)) return true;
              }
              // Shadow DOM host relationship
              let root = targetEl.getRootNode && targetEl.getRootNode();
              while (root && root.host) {
                if (root.host === topEl) return true;
                root = root.host.getRootNode && root.host.getRootNode();
              }
              return false;
            }

            let blocker = null;
            for (const pt of candidates) {
              if (pt.x < 0 || pt.y < 0 || pt.x > window.innerWidth || pt.y > window.innerHeight) continue;
              const stack = document.elementsFromPoint(pt.x, pt.y);
              const top = stack[0];
              if (isSameOrInside(top, el)) {
                return resolve({
                  ok: true,
                  focusedContentEditable,
                  box,
                  point: { x: Math.round(pt.x), y: Math.round(pt.y) },
                });
              }
              if (!blocker && top) blocker = top;
            }

            const bRole = blocker ? (blocker.getAttribute("role") || blocker.tagName.toLowerCase()) : "unknown";
            const bText = blocker ? (blocker.innerText || blocker.getAttribute("aria-label") || "").replace(/\\s+/g, " ").trim().slice(0, 70) : "";
            const bId = blocker && blocker.id ? "#" + blocker.id : "";
            return resolve({
              ok: false,
              reason: "occluded",
              occludedBy: {
                tag: blocker ? blocker.tagName.toLowerCase() : "unknown",
                role: bRole,
                text: bText,
                cssPath: bId || (blocker ? blocker.tagName.toLowerCase() : ""),
              },
            });
          });
        });
      })`,
      { timeoutMs: 4000 }
    );

    if (gate.ok && gate.box && gate.point) {
      // Apply subtle human jitter around the verified unoccluded point (clamped inside box)
      const pt =
        gate.box.width > 16 && gate.box.height > 12
          ? {
              x: Math.max(
                gate.box.x + 2,
                Math.min(gate.box.x + gate.box.width - 2, Math.round(gate.point.x + (Math.random() - 0.5) * 4))
              ),
              y: Math.max(
                gate.box.y + 2,
                Math.min(gate.box.y + gate.box.height - 2, Math.round(gate.point.y + (Math.random() - 0.5) * 4))
              ),
            }
          : gate.point;
      // Local iframe DOM rects use the iframe viewport, but CDP dispatches
      // input in session coordinates. The owner's content quad excludes borders.
      const frame = tab.getChildFrame(resolved.frameIndex);
      if (frame?.localChild) {
        const { backendNodeId } = await frame.session.send<{ backendNodeId: number }>(
          "DOM.getFrameOwner", { frameId: frame.frameId }
        );
        const { model } = await frame.session.send<{ model: { content: number[] } }>(
          "DOM.getBoxModel", { backendNodeId }
        );
        pt.x += model.content[0]!;
        pt.y += model.content[1]!;
        gate.box.x += model.content[0]!;
        gate.box.y += model.content[1]!;
      }
      return { resolved, focusedContentEditable: gate.focusedContentEditable, box: gate.box, x: pt.x, y: pt.y };
    }

    // Fail fast on deterministic occlusion — tell the agent the EXACT blocking element!
    if (gate.reason === "occluded" && gate.occludedBy) {
      const b = gate.occludedBy;
      // See if blocker maps to an existing @eN ref
      let blockerRef = "";
      for (const el of tab.refMap.values()) {
        if (b.text && el.name && el.name.toLowerCase().includes(b.text.toLowerCase().slice(0, 25))) {
          blockerRef = ` [${el.ref}]`;
          break;
        }
      }
      const desc = `${b.role}${b.text ? ` "${b.text}"` : ""}${b.cssPath ? ` (${b.cssPath})` : ""}${blockerRef}`;
      throw new OcclusionError(resolved.label, desc);
    }

    if (gate.reason === "Element is disabled" || gate.reason === "Element is read-only") {
      throw new Error(`${resolved.label}: ${gate.reason}`);
    }

    lastError = gate.reason ?? "Actionability check failed";
    await sleep(55);
  }

  throw new Error(`Timed out after ${timeoutMs}ms waiting for ${JSON.stringify(target)}: ${lastError}`);
}
