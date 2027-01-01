import type { TabController } from "../browser/tab.ts";
import { jitterPointInRect, type RectBox } from "../cdp/input.ts";
import type { ExtractedElement } from "./diff.ts";
import { extractPageSnapshot } from "./extractor.ts";
import { resolveTarget, type ResolvedTarget, type TargetSpec } from "./resolver.ts";

export interface ActionablePoint {
  resolved: ResolvedTarget;
  focusedContentEditable?: boolean;
  box: RectBox;
  x: number;
  y: number;
}

export interface OcclusionDetails {
  blockerTag?: string;
  blockerRole?: string;
  blockerText?: string;
  blockerId?: string;
  blockerClasses?: string[];
  blockerSelector?: string;
  blockerRef?: string;
  dialogSummary?: string;
  dialogRefs?: string[];
}

export class OcclusionError extends Error {
  constructor(
    public readonly targetLabel: string,
    public readonly blockerDescription: string,
    public readonly details?: OcclusionDetails
  ) {
    super(`Target ${targetLabel} is occluded by ${blockerDescription}`);
    this.name = "OcclusionError";
  }
}

export class StaleRefError extends Error {
  constructor(
    public readonly ref: string,
    message: string,
    public readonly candidates?: string[]
  ) {
    super(message);
    this.name = "StaleRefError";
  }
}

export class DisabledElementError extends Error {
  constructor(
    public readonly targetLabel: string,
    message: string,
    public readonly validationHints?: string[]
  ) {
    super(message);
    this.name = "DisabledElementError";
  }
}

interface OcclusionDialogControl {
  cssPath: string;
  role: string;
  name: string;
}

interface OcclusionBlockerPayload {
  tag: string;
  role: string;
  id: string;
  classes: string[];
  text: string;
  cssPath: string;
  clickableCssPath?: string;
  clickableRole?: string;
  clickableName?: string;
  position?: string;
  rect?: { top: number; bottom: number; left: number; right: number; width: number; height: number };
  viewport?: { width: number; height: number };
  dialog?: {
    tag: string;
    role: string;
    id: string;
    classes: string[];
    label: string;
    controls: OcclusionDialogControl[];
  };
}

interface DisabledPayload {
  kind: string;
  hints: string[];
}

interface GateResult {
  ok: boolean;
  focusedContentEditable?: boolean;
  reason?: string;
  detached?: boolean;
  occludedBy?: OcclusionBlockerPayload;
  disabledInfo?: DisabledPayload;
  offscreenInfo?: { x: number; y: number; width: number; height: number; vw: number; vh: number };
  box?: RectBox;
  point?: { x: number; y: number };
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function normalizeText(s?: string): string {
  return (s ?? "").replace(/\s+/g, " ").trim().toLowerCase();
}

function isSnapshotRef(target: TargetSpec): target is string {
  return typeof target === "string" && target.trim().startsWith("@");
}

function buildResolvedFromElement(tab: TabController, el: ExtractedElement): ResolvedTarget {
  if (el.frameIndex === 0) {
    return {
      label: `${el.ref} ${el.role} "${el.name}"`,
      frameIndex: 0,
      session: tab.session,
      isolated: tab.isolated,
      cssPath: el.cssPath,
      backendNodeId: el.backendNodeId,
      ref: el.ref,
      element: el,
    };
  }
  const child = tab.getChildFrame(el.frameIndex);
  if (!child) {
    throw new Error(`Frame @f${el.frameIndex} is no longer attached`);
  }
  return {
    label: `${el.ref} ${el.role} "${el.name}"`,
    frameIndex: el.frameIndex,
    session: child.session,
    isolated: child.isolated,
    cssPath: el.cssPath,
    backendNodeId: el.backendNodeId,
    ref: el.ref,
    element: el,
  };
}

interface ReResolveOutcome {
  status: "resolved" | "ambiguous" | "missing";
  resolved?: ResolvedTarget;
  candidates?: ExtractedElement[];
  nearMatches?: ExtractedElement[];
}

async function reResolveDetachedElement(
  tab: TabController,
  orig: ExtractedElement
): Promise<ReResolveOutcome> {
  const scopes: Array<"auto" | "full"> = ["auto", "full"];
  let lastNear: ExtractedElement[] = [];

  for (const scope of scopes) {
    const { snapshot } = await extractPageSnapshot(tab, { scope });
    const wantRole = normalizeText(orig.role);
    const wantTag = normalizeText(orig.tag);
    const wantName = normalizeText(orig.name);
    const wantPlaceholder = normalizeText(orig.placeholder);
    const wantLabel = normalizeText(orig.label);
    const wantHref = normalizeText(orig.href);

    const exactMatches: Array<{ el: ExtractedElement; score: number }> = [];
    const nearMatches: ExtractedElement[] = [];

    for (const el of snapshot.elements) {
      const elRole = normalizeText(el.role);
      const elTag = normalizeText(el.tag);
      const roleMatches = wantRole ? elRole === wantRole : elTag === wantTag;
      if (!roleMatches) continue;

      const elName = normalizeText(el.name);
      const elPh = normalizeText(el.placeholder);
      const elLabel = normalizeText(el.label);

      let matched = false;
      if (wantName) {
        if (elName === wantName) {
          matched = true;
        } else if (elName && (elName.includes(wantName) || wantName.includes(elName))) {
          nearMatches.push(el);
        }
      } else if (wantPlaceholder && elPh === wantPlaceholder) {
        matched = true;
      } else if (wantLabel && (elLabel === wantLabel || elName === wantLabel)) {
        matched = true;
      } else if (orig.cssPath && el.cssPath === orig.cssPath) {
        matched = true;
      }

      if (!matched) continue;

      let score = 0;
      if (el.frameIndex === orig.frameIndex) score += 8;
      if (elTag === wantTag) score += 4;
      if (wantHref && normalizeText(el.href) === wantHref) score += 4;
      if (wantPlaceholder && elPh === wantPlaceholder) score += 3;
      if (orig.type && el.type === orig.type) score += 2;
      if (orig.cssPath && el.cssPath === orig.cssPath) score += 6;
      exactMatches.push({ el, score });
    }

    if (exactMatches.length === 1) {
      return {
        status: "resolved",
        resolved: buildResolvedFromElement(tab, exactMatches[0]!.el),
      };
    }

    if (exactMatches.length > 1) {
      exactMatches.sort((a, b) => b.score - a.score);
      const topScore = exactMatches[0]!.score;
      const topGroup = exactMatches.filter((m) => m.score === topScore);
      if (topGroup.length === 1) {
        return {
          status: "resolved",
          resolved: buildResolvedFromElement(tab, topGroup[0]!.el),
        };
      }
      return {
        status: "ambiguous",
        candidates: topGroup.slice(0, 5).map((m) => m.el),
      };
    }

    if (nearMatches.length > 0) {
      lastNear = nearMatches.slice(0, 3);
    }
  }

  return { status: "missing", nearMatches: lastNear };
}

function formatBlockerTagSelector(b: {
  tag: string;
  id?: string;
  classes?: string[];
  role?: string;
}): string {
  const tag = b.tag || "element";
  const idPart = b.id ? `#${b.id}` : "";
  const classPart =
    b.classes && b.classes.length > 0 ? `.${b.classes.slice(0, 3).join(".")}` : "";
  const rolePart = b.role && b.role.toLowerCase() !== tag.toLowerCase() ? ` role="${b.role}"` : "";
  return `<${tag}${idPart}${classPart}${rolePart}>`;
}

function findMatchingRef(
  tab: TabController,
  frameIndex: number,
  targetCssPath: string | undefined,
  targetName: string | undefined,
  candidateCssPaths: Array<string | undefined>,
  candidateText?: string,
  candidateRole?: string
): ExtractedElement | undefined {
  const targetNormName = normalizeText(targetName);

  // 1. Exact DOM cssPath match (highest precision; never match the target itself)
  for (const path of candidateCssPaths) {
    if (!path) continue;
    for (const el of tab.refMap.values()) {
      if (el.frameIndex !== frameIndex) continue;
      if (targetCssPath && el.cssPath === targetCssPath) continue;
      if (el.cssPath === path) return el;
    }
  }

  // 2. Exact normalized name match ONLY when blocker text is distinct from target's own text
  const blockerNormText = normalizeText(candidateText);
  if (!blockerNormText || blockerNormText.length < 2) return undefined;
  if (
    targetNormName &&
    (blockerNormText === targetNormName ||
      blockerNormText.includes(targetNormName) ||
      targetNormName.includes(blockerNormText))
  ) {
    return undefined;
  }

  const nameMatches: ExtractedElement[] = [];
  for (const el of tab.refMap.values()) {
    if (el.frameIndex !== frameIndex) continue;
    if (targetCssPath && el.cssPath === targetCssPath) continue;
    const elName = normalizeText(el.name);
    if (!elName) continue;
    if (targetNormName && elName === targetNormName) continue;
    if (elName === blockerNormText) {
      if (!candidateRole || normalizeText(el.role) === normalizeText(candidateRole)) {
        nameMatches.push(el);
      }
    }
  }
  return nameMatches.length === 1 ? nameMatches[0] : undefined;
}

async function buildOcclusionError(
  tab: TabController,
  resolved: ResolvedTarget,
  b: OcclusionBlockerPayload
): Promise<OcclusionError> {
  // Best-effort refresh so newly appeared modals/overlays have live @eN refs ready to click
  await extractPageSnapshot(tab, { scope: "auto" }).catch(() => {});

  const targetName = resolved.element?.name;
  const blockerEl = findMatchingRef(
    tab,
    resolved.frameIndex,
    resolved.cssPath,
    targetName,
    [b.cssPath, b.clickableCssPath],
    b.clickableName || b.text,
    b.clickableRole || b.role
  );

  const tagSpec = formatBlockerTagSelector(b);
  const textPart = b.text ? ` "${b.text}"` : "";
  const refPart = blockerEl ? ` [${blockerEl.ref}]` : "";

  const dialogRefs: string[] = [];
  let dialogSummary: string | undefined;

  if (b.dialog) {
    const dTag = formatBlockerTagSelector(b.dialog);
    const dLabel = b.dialog.label ? ` "${b.dialog.label}"` : "";
    dialogSummary = `${dTag}${dLabel}`;

    const seenRefs = new Set<string>();
    for (const ctrl of b.dialog.controls) {
      const matched = findMatchingRef(
        tab,
        resolved.frameIndex,
        resolved.cssPath,
        targetName,
        [ctrl.cssPath],
        ctrl.name,
        ctrl.role
      );
      if (matched && !seenRefs.has(matched.ref)) {
        seenRefs.add(matched.ref);
        dialogRefs.push(`${matched.ref} ${matched.role}${matched.name ? ` "${matched.name}"` : ""}`);
      } else if (!matched && ctrl.name) {
        dialogRefs.push(`${ctrl.role} "${ctrl.name}" (${ctrl.cssPath})`);
      }
      if (dialogRefs.length >= 5) break;
    }
  }

  let desc = `${tagSpec}${textPart}${refPart}`;
  if (b.cssPath && !b.id) {
    desc += ` (selector: ${b.cssPath})`;
  }
  if (dialogSummary) {
    const refsSuffix =
      dialogRefs.length > 0 ? `; actionable refs: ${dialogRefs.join(", ")}` : "";
    desc += ` [topmost dialog: ${dialogSummary}${refsSuffix}]`;
  }

  return new OcclusionError(resolved.label, desc, {
    blockerTag: b.tag,
    blockerRole: b.role || b.tag,
    blockerText: b.text || undefined,
    blockerId: b.id || undefined,
    blockerClasses: b.classes.length > 0 ? b.classes : undefined,
    blockerSelector: b.cssPath || undefined,
    blockerRef: blockerEl?.ref,
    dialogSummary,
    dialogRefs: dialogRefs.length > 0 ? dialogRefs : undefined,
  });
}

function computeStickyScrollNudge(b: OcclusionBlockerPayload, box?: RectBox): number {
  if (!box || !b.rect || !b.viewport) return 0;
  if (b.position !== "fixed" && b.position !== "sticky") return 0;
  const vh = b.viewport.height;
  // Top sticky header covering the target
  if (b.rect.top <= 16 && b.rect.bottom < vh * 0.45 && box.y < b.rect.bottom) {
    return -(Math.ceil(b.rect.bottom - box.y) + 24);
  }
  // Bottom sticky bar covering the target
  if (b.rect.bottom >= vh - 16 && b.rect.top > vh * 0.55 && box.y + box.height > b.rect.top) {
    return Math.ceil(box.y + box.height - b.rect.top) + 24;
  }
  return 0;
}

/**
 * Playwright-grade Actionability Gate:
 * 1. Presence & visibility poll (with detached-ref auto-re-resolve via stored metadata)
 * 2. Scroll into center of viewport (with sticky-header retry & settle)
 * 3. 2-rAF bounding-box stability check (<= 2px delta across frames)
 * 4. Enabled / editable check (with brief enablement settle + validation diagnostics)
 * 5. `document.elementsFromPoint()` occlusion check across center + 4 inset points,
 *    retrying once after layout settle and returning rich blocker + topmost dialog diagnostics.
 */
export async function ensureActionable(
  tab: TabController,
  target: TargetSpec,
  opts: {
    resolved?: ResolvedTarget;
    requireEditable?: boolean;
    timeoutMs?: number;
    disabledTimeoutMs?: number;
    checkOcclusion?: boolean;
  } = {}
): Promise<ActionablePoint> {
  const timeoutMs = opts.timeoutMs ?? 5000;
  const checkOcclusion = opts.checkOcclusion ?? true;
  const requireEditable = opts.requireEditable ?? false;
  const disabledWaitMs =
    opts.disabledTimeoutMs ?? Math.min(1200, Math.max(300, Math.floor(timeoutMs * 0.4)));
  const deadline = Date.now() + timeoutMs;

  let activeResolved: ResolvedTarget | undefined = opts.resolved;
  let originalElement: ExtractedElement | undefined = opts.resolved?.element;
  let originalRef: string | undefined =
    opts.resolved?.ref ?? (isSnapshotRef(target) ? target.trim() : undefined);

  let occlusionRetries = 0;
  let scrollNudgeY = 0;
  let detachRetries = 0;
  let reResolvedFromStaleRef = false;
  let disabledSince: number | null = null;
  let lastError = "Element not found";

  while (Date.now() < deadline) {
    let resolved: ResolvedTarget;
    try {
      resolved = activeResolved ?? (await resolveTarget(tab, target, { allowRefresh: true }));
      if (!originalElement && resolved.element) originalElement = resolved.element;
      if (!originalRef && resolved.ref) originalRef = resolved.ref;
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
        const msg = err instanceof Error ? err.message : String(err);
        lastError = msg;
        if (/node with given id|could not find node/i.test(msg) && originalElement && !reResolvedFromStaleRef) {
          activeResolved = undefined;
          const outcome = await reResolveDetachedElement(tab, originalElement);
          if (outcome.status === "resolved" && outcome.resolved) {
            activeResolved = outcome.resolved;
            reResolvedFromStaleRef = true;
            continue;
          }
        }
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
        const scrollNudgeY = ${JSON.stringify(scrollNudgeY)};

        function cleanText(raw, maxLen) {
          if (!raw) return "";
          const s = String(raw).replace(/\\s+/g, " ").trim();
          return s.length > maxLen ? s.slice(0, maxLen) : s;
        }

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

        function computeLocalCssPath(el, rootDoc) {
          if (!el || el.nodeType !== 1) return "";
          if (el.id && /^[A-Za-z_][\\w:-]*$/.test(el.id)) {
            if (rootDoc === document && document.getElementById(el.id) === el) {
              return "#" + CSS.escape(el.id);
            }
            try {
              if (rootDoc.querySelector("#" + CSS.escape(el.id)) === el) {
                return "#" + CSS.escape(el.id);
              }
            } catch {}
          }
          const testId = el.getAttribute("data-testid") || el.getAttribute("data-test-id");
          if (testId) {
            return '[data-testid="' + testId.replace(/"/g, '\\\\"') + '"]';
          }
          const parts = [];
          let cur = el;
          let depth = 0;
          while (cur && cur.nodeType === 1 && depth < 6) {
            let seg = cur.tagName.toLowerCase();
            if (cur.id && /^[A-Za-z_][\\w:-]*$/.test(cur.id)) {
              parts.unshift("#" + CSS.escape(cur.id));
              break;
            }
            const parent = cur.parentElement;
            if (parent) {
              let idx = 1;
              let hasNextSame = false;
              let sib = cur.previousElementSibling;
              while (sib) {
                if (sib.tagName === cur.tagName) idx++;
                sib = sib.previousElementSibling;
              }
              if (idx === 1) {
                let nextSib = cur.nextElementSibling;
                while (nextSib) {
                  if (nextSib.tagName === cur.tagName) { hasNextSame = true; break; }
                  nextSib = nextSib.nextElementSibling;
                }
              }
              if (idx > 1 || hasNextSame) {
                seg += ":nth-of-type(" + idx + ")";
              }
            }
            parts.unshift(seg);
            cur = parent;
            depth++;
          }
          return parts.join(" > ");
        }

        function computeCssPath(el) {
          if (!el || el.nodeType !== 1) return "";
          const segments = [];
          let current = el;
          while (current) {
            const rootNode = current.getRootNode ? current.getRootNode() : document;
            segments.unshift(computeLocalCssPath(current, rootNode && rootNode.querySelectorAll ? rootNode : document));
            if (rootNode && rootNode.host) {
              current = rootNode.host;
            } else {
              break;
            }
          }
          return segments.join(" >>> ");
        }

        function isElVisible(node) {
          if (!node || node.nodeType !== 1) return false;
          if (typeof node.checkVisibility === "function") {
            try {
              if (!node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
            } catch {}
          }
          const r = node.getBoundingClientRect();
          return r.width >= 2 && r.height >= 2;
        }

        function inferRole(node) {
          const explicit = node.getAttribute("role");
          if (explicit) return explicit.toLowerCase();
          const tag = node.tagName;
          if (tag === "A") return "link";
          if (tag === "BUTTON" || tag === "SUMMARY") return "button";
          if (tag === "SELECT") return "combobox";
          if (tag === "TEXTAREA") return "textbox";
          if (tag === "INPUT") {
            const t = (node.type || "text").toLowerCase();
            if (t === "checkbox") return "checkbox";
            if (t === "radio") return "radio";
            if (t === "submit" || t === "button" || t === "reset") return "button";
            if (t === "search") return "searchbox";
            return "textbox";
          }
          return tag.toLowerCase();
        }

        function getShortName(node) {
          const aria = node.getAttribute("aria-label");
          if (aria && aria.trim()) return cleanText(aria, 70);
          const labelledBy = node.getAttribute("aria-labelledby");
          if (labelledBy) {
            const txt = labelledBy.split(/\\s+/).map(id => document.getElementById(id)?.textContent || "").join(" ");
            const cleaned = cleanText(txt, 70);
            if (cleaned) return cleaned;
          }
          if (node.id) {
            const lbl = document.querySelector('label[for="' + CSS.escape(node.id) + '"]');
            if (lbl && lbl.textContent) {
              const lt = cleanText(lbl.textContent, 70);
              if (lt) return lt;
            }
          }
          const title = node.getAttribute("title");
          const txt = cleanText(node.innerText || node.textContent || "", 70);
          return txt || cleanText(title || node.placeholder || node.name || "", 70);
        }

        function getClasses(node) {
          if (!node || !node.classList) return [];
          return Array.from(node.classList).filter((c) => c && c.length <= 40).slice(0, 3);
        }

        function collectValidationHints(control) {
          const hints = [];
          const seen = new Set();
          const controlText = cleanText(control.innerText || control.textContent || "", 80).toLowerCase();
          const addHint = (text) => {
            const t = cleanText(text, 90);
            if (!t || t.length < 2) return;
            const low = t.toLowerCase();
            if (low === controlText || seen.has(low)) return;
            seen.add(low);
            hints.push(t);
          };

          const refIds = ((control.getAttribute("aria-errormessage") || "") + " " + (control.getAttribute("aria-describedby") || "")).trim();
          if (refIds) {
            for (const id of refIds.split(/\\s+/)) {
              const node = id ? document.getElementById(id) : null;
              if (node && isElVisible(node)) addHint(node.innerText || node.textContent);
            }
          }
          const ctrlTitle = control.getAttribute("title");
          if (ctrlTitle) addHint(ctrlTitle);

          const scope =
            control.closest('form, dialog, [role="dialog"], [role="alertdialog"]') ||
            (control.parentElement && control.parentElement.parentElement) ||
            control.parentElement;

          if (scope) {
            const alertNodes = scope.querySelectorAll(
              '[role="alert"], [aria-live="assertive"], [aria-live="polite"], .error, .error-message, .invalid-feedback, .field-error, [data-error]'
            );
            for (const n of alertNodes) {
              if (hints.length >= 4) break;
              if (n === control || !isElVisible(n)) continue;
              addHint(n.innerText || n.textContent);
            }

            const fields = scope.querySelectorAll("input, textarea, select, [aria-invalid='true'], [aria-required='true']");
            for (const f of fields) {
              if (hints.length >= 4) break;
              if (f === control || !isElVisible(f)) continue;
              const fName = getShortName(f) || f.getAttribute("placeholder") || f.getAttribute("name") || f.tagName.toLowerCase();
              const isAriaInvalid = f.getAttribute("aria-invalid") === "true";
              const vMsg = typeof f.validationMessage === "string" ? f.validationMessage.trim() : "";
              const isReq = Boolean(f.required) || f.getAttribute("aria-required") === "true";
              const t = (f.type || "").toLowerCase();
              const isUncheckedReq = isReq && (t === "checkbox" || t === "radio") && !f.checked;
              const isEmptyReq = isReq && t !== "checkbox" && t !== "radio" && !String(f.value || "").trim();

              if (isAriaInvalid) {
                addHint('Invalid field "' + fName + '"' + (vMsg ? ": " + vMsg : ""));
              } else if (isUncheckedReq) {
                addHint('Required unchecked: "' + fName + '"');
              } else if (isEmptyReq) {
                addHint('Required empty: "' + fName + '"');
              } else if (vMsg) {
                addHint('"' + fName + '": ' + vMsg);
              }
            }
          }
          return hints.slice(0, 4);
        }

        function describeTopmostDialog(blockerEl) {
          let dlg = blockerEl && typeof blockerEl.closest === "function"
            ? blockerEl.closest('dialog[open], [role="dialog"], [role="alertdialog"]')
            : null;
          if (!dlg) {
            const dialogs = Array.from(
              document.querySelectorAll('dialog[open], [role="dialog"][aria-modal="true"], [role="alertdialog"], [role="dialog"]')
            ).reverse();
            dlg = dialogs.find((d) => isElVisible(d)) || null;
          }
          if (!dlg || !isElVisible(dlg)) return undefined;

          const heading = dlg.querySelector("h1, h2, h3, [role='heading']");
          const label =
            cleanText(dlg.getAttribute("aria-label") || "", 70) ||
            (heading ? cleanText(heading.innerText || heading.textContent, 70) : "") ||
            cleanText(dlg.innerText || "", 70);

          const controls = [];
          const candidates = dlg.querySelectorAll(
            'button, a[href], input, select, textarea, [role="button"], [role="link"], [tabindex="0"]'
          );
          for (const c of candidates) {
            if (controls.length >= 6) break;
            if (!isElVisible(c)) continue;
            const name = getShortName(c);
            const role = inferRole(c);
            if (!name && c.tagName !== "INPUT" && c.tagName !== "SELECT" && c.tagName !== "TEXTAREA") continue;
            controls.push({
              cssPath: computeCssPath(c),
              role,
              name,
            });
          }

          return {
            tag: dlg.tagName.toLowerCase(),
            role: dlg.getAttribute("role") || dlg.tagName.toLowerCase(),
            id: dlg.id || "",
            classes: getClasses(dlg),
            label,
            controls,
          };
        }

        const el = queryDeep(selector);
        if (!el || !el.isConnected) {
          return resolve({ ok: false, reason: "Element not attached in DOM", detached: true });
        }

        if (typeof el.checkVisibility === "function") {
          try {
            if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) {
              return resolve({ ok: false, reason: "Element is not visible" });
            }
          } catch {}
        }

        const nativeDisabled = Boolean(el.disabled) || (typeof el.matches === "function" && el.matches(":disabled"));
        const ariaDisabled = el.getAttribute("aria-disabled") === "true";
        if (nativeDisabled || ariaDisabled) {
          const kind = nativeDisabled && ariaDisabled
            ? 'disabled + aria-disabled="true"'
            : nativeDisabled
              ? "disabled"
              : 'aria-disabled="true"';
          return resolve({
            ok: false,
            reason: "Element is disabled",
            disabledInfo: {
              kind,
              hints: collectValidationHints(el),
            },
          });
        }

        if (requireEditable && el.readOnly) {
          return resolve({ ok: false, reason: "Element is read-only" });
        }

        try {
          el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
        } catch {}

        if (scrollNudgeY !== 0) {
          try {
            let scrolled = false;
            let cur = el.parentElement;
            while (cur && cur !== document.body && cur !== document.documentElement) {
              const st = getComputedStyle(cur);
              if ((st.overflowY === "auto" || st.overflowY === "scroll") && cur.scrollHeight > cur.clientHeight) {
                cur.scrollTop += scrollNudgeY;
                scrolled = true;
                break;
              }
              cur = cur.parentElement;
            }
            if (!scrolled) window.scrollBy(0, scrollNudgeY);
          } catch {}
        }

        // 2-rAF stability check (<= 2px tolerance)
        requestAnimationFrame(() => {
          if (!el.isConnected) {
            return resolve({ ok: false, reason: "Element not attached in DOM", detached: true });
          }
          const r1 = el.getBoundingClientRect();
          if (r1.width < 2 || r1.height < 2) {
            return resolve({ ok: false, reason: "Element has zero size" });
          }
          requestAnimationFrame(() => {
            if (!el.isConnected) {
              return resolve({ ok: false, reason: "Element not attached in DOM", detached: true });
            }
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
                if (targetEl.contains(topEl)) return true;
                if (topEl.tagName === "LABEL" && topEl.contains(targetEl)) return true;
              }
              let root = targetEl.getRootNode && targetEl.getRootNode();
              while (root && root.host) {
                if (root.host === topEl) return true;
                root = root.host.getRootNode && root.host.getRootNode();
              }
              return false;
            }

            let blocker = null;
            let inViewportCount = 0;
            for (const pt of candidates) {
              if (pt.x < 0 || pt.y < 0 || pt.x > window.innerWidth || pt.y > window.innerHeight) continue;
              inViewportCount++;
              const stack = document.elementsFromPoint(pt.x, pt.y);
              const top = stack[0] || null;
              let pierced = top;
              for (
                let d = 0;
                d < 6 && pierced && pierced.shadowRoot && typeof pierced.shadowRoot.elementsFromPoint === "function";
                d++
              ) {
                const inner = pierced.shadowRoot.elementsFromPoint(pt.x, pt.y)[0];
                if (!inner || inner === pierced) break;
                pierced = inner;
              }
              if (isSameOrInside(pierced, el) || (pierced === top && isSameOrInside(top, el))) {
                return resolve({
                  ok: true,
                  focusedContentEditable,
                  box,
                  point: { x: Math.round(pt.x), y: Math.round(pt.y) },
                });
              }
              if (!blocker && (pierced || top)) blocker = pierced || top;
            }

            if (inViewportCount === 0) {
              return resolve({
                ok: false,
                reason: "offscreen",
                box,
                offscreenInfo: {
                  x: box.x,
                  y: box.y,
                  width: box.width,
                  height: box.height,
                  vw: window.innerWidth,
                  vh: window.innerHeight,
                },
              });
            }

            const bTag = blocker ? blocker.tagName.toLowerCase() : "unknown";
            const bRole = blocker ? (blocker.getAttribute("role") || "") : "";
            const bText = blocker
              ? cleanText(blocker.innerText || blocker.getAttribute("aria-label") || blocker.getAttribute("title") || "", 80)
              : "";
            const bId = blocker && blocker.id ? blocker.id : "";
            const bClasses = blocker ? getClasses(blocker) : [];
            const bCssPath = blocker ? computeCssPath(blocker) : "";
            const clickableAncestor =
              blocker && typeof blocker.closest === "function"
                ? blocker.closest('button, a[href], input, select, textarea, [role="button"], [role="link"], [role="menuitem"], [role="tab"]')
                : null;
            const bStylePos = blocker ? (getComputedStyle(blocker).position || "") : "";
            const bRectRaw = blocker ? blocker.getBoundingClientRect() : null;

            return resolve({
              ok: false,
              reason: "occluded",
              box,
              occludedBy: {
                tag: bTag,
                role: bRole,
                id: bId,
                classes: bClasses,
                text: bText,
                cssPath: bCssPath,
                clickableCssPath: clickableAncestor ? computeCssPath(clickableAncestor) : undefined,
                clickableRole: clickableAncestor ? inferRole(clickableAncestor) : undefined,
                clickableName: clickableAncestor ? getShortName(clickableAncestor) : undefined,
                position: bStylePos,
                rect: bRectRaw
                  ? {
                      top: Math.round(bRectRaw.top),
                      bottom: Math.round(bRectRaw.bottom),
                      left: Math.round(bRectRaw.left),
                      right: Math.round(bRectRaw.right),
                      width: Math.round(bRectRaw.width),
                      height: Math.round(bRectRaw.height),
                    }
                  : undefined,
                viewport: { width: window.innerWidth, height: window.innerHeight },
                dialog: describeTopmostDialog(blocker),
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

    // Detached DOM recovery: invalidate cached resolved node and re-resolve once using stored metadata
    if (gate.detached || gate.reason === "Element not attached in DOM") {
      activeResolved = undefined;
      lastError = "Element not attached in DOM";

      if (isSnapshotRef(target) && originalElement) {
        detachRetries++;
        // First, allow a brief settle in case a transient SPA render re-attaches the same selector
        if (detachRetries === 1 && !reResolvedFromStaleRef && Date.now() + 140 < deadline) {
          activeResolved = resolved;
          await sleep(140);
          continue;
        }

        if (!reResolvedFromStaleRef) {
          let outcome = await reResolveDetachedElement(tab, originalElement);
          if (outcome.status === "missing" && Date.now() + 250 < deadline) {
            await sleep(250);
            outcome = await reResolveDetachedElement(tab, originalElement);
          }

          if (outcome.status === "resolved" && outcome.resolved) {
            activeResolved = outcome.resolved;
            reResolvedFromStaleRef = true;
            disabledSince = null;
            occlusionRetries = 0;
            scrollNudgeY = 0;
            continue;
          }
          if (outcome.status === "ambiguous" && outcome.candidates) {
            const list = outcome.candidates.map(
              (c) => `${c.ref} ${c.role}${c.name ? ` "${c.name}"` : ""}`
            );
            throw new StaleRefError(
              originalRef ?? target,
              `Stale ref ${originalRef ?? target} (${originalElement.role}${originalElement.name ? ` "${originalElement.name}"` : ""}) detached from DOM; found ${list.length} matching candidates after refresh: ${list.join(", ")}. Call browser_inspect or use a more specific target.`,
              list
            );
          }

          const nearList = (outcome.nearMatches ?? []).map(
            (c) => `${c.ref} ${c.role}${c.name ? ` "${c.name}"` : ""}`
          );
          const nearSuffix =
            nearList.length > 0 ? ` Similar elements now present: ${nearList.join(", ")}.` : "";
          throw new StaleRefError(
            originalRef ?? target,
            `Stale ref ${originalRef ?? target} (${originalElement.role}${originalElement.name ? ` "${originalElement.name}"` : ""}) detached from DOM and is no longer present on the page.${nearSuffix} Call browser_inspect to refresh refs.`,
            nearList.length > 0 ? nearList : undefined
          );
        }

        // Already re-resolved once and detached again
        throw new StaleRefError(
          originalRef ?? target,
          `Stale ref ${originalRef ?? target} (${originalElement.role}${originalElement.name ? ` "${originalElement.name}"` : ""}) detached again after automatic re-resolution. Call browser_inspect to refresh refs.`
        );
      }

      // Semantic locator or raw CSS selector: re-resolve fresh on next iteration
      await sleep(80);
      continue;
    }

    // Occlusion: retry once after short layout settle (and sticky-bar scroll nudge if applicable)
    if (gate.reason === "occluded" && gate.occludedBy) {
      if (occlusionRetries === 0 && Date.now() + 180 < deadline) {
        occlusionRetries++;
        scrollNudgeY = computeStickyScrollNudge(gate.occludedBy, gate.box);
        await sleep(160);
        continue;
      }
      throw await buildOcclusionError(tab, resolved, gate.occludedBy);
    }

    // Offscreen after scrollIntoView: retry briefly instead of reporting "occluded by unknown"
    if (gate.reason === "offscreen" && gate.offscreenInfo) {
      const o = gate.offscreenInfo;
      lastError = `Element is outside viewport (rect ${o.x},${o.y} ${o.width}x${o.height} vs viewport ${o.vw}x${o.vh})`;
      await sleep(120);
      continue;
    }

    // Disabled control: wait briefly in case a preceding step / async validation enables it
    if (gate.reason === "Element is disabled") {
      if (disabledSince === null) disabledSince = Date.now();
      const waitedMs = Date.now() - disabledSince;
      if (waitedMs < disabledWaitMs && Date.now() + 80 < deadline) {
        await sleep(80);
        continue;
      }
      const kind = gate.disabledInfo?.kind ?? "disabled";
      const hints = gate.disabledInfo?.hints ?? [];
      const hintsSuffix =
        hints.length > 0
          ? `. Validation hints: ${hints.join("; ")}`
          : ". Check prerequisite form fields or page state before retrying.";
      throw new DisabledElementError(
        resolved.label,
        `${resolved.label}: Element is disabled (${kind}, waited ${waitedMs}ms)${hintsSuffix}`,
        hints
      );
    }

    if (gate.reason === "Element is read-only") {
      throw new Error(`${resolved.label}: ${gate.reason}`);
    }

    disabledSince = null;
    lastError = gate.reason ?? "Actionability check failed";
    await sleep(55);
  }

  throw new Error(`Timed out after ${timeoutMs}ms waiting for ${JSON.stringify(target)}: ${lastError}`);
}
