import type { TabController } from "../browser/tab.ts";
import type { CdpSession } from "../cdp/client.ts";
import type { IsolatedWorldManager } from "../cdp/isolated-eval.ts";
import type { ExtractedElement } from "./diff.ts";
import { extractPageSnapshot } from "./extractor.ts";

export interface SemanticLocator {
  role?: string;
  name?: string;
  placeholder?: string;
  text?: string;
  css?: string;
  label?: string;
  index?: number;
}

export type TargetSpec = string | SemanticLocator;

export interface ResolvedTarget {
  label: string;
  frameIndex: number;
  session: CdpSession;
  isolated: IsolatedWorldManager;
  cssPath?: string;
  backendNodeId?: number;
  ref?: string;
  element?: ExtractedElement;
}

function getFrameHandles(
  tab: TabController,
  frameIndex: number
): { session: CdpSession; isolated: IsolatedWorldManager } {
  if (frameIndex === 0) {
    return { session: tab.session, isolated: tab.isolated };
  }
  const child = tab.getChildFrame(frameIndex);
  if (!child) {
    throw new Error(`Frame @f${frameIndex} is no longer attached`);
  }
  return { session: child.session, isolated: child.isolated };
}

function matchesLocator(el: ExtractedElement, loc: SemanticLocator): boolean {
  if (loc.role && el.role.toLowerCase() !== loc.role.toLowerCase()) return false;
  if (loc.name) {
    const needle = loc.name.trim().toLowerCase();
    const hay = `${el.name} ${el.label ?? ""}`.toLowerCase();
    if (!hay.includes(needle)) return false;
  }
  if (loc.placeholder) {
    const needle = loc.placeholder.toLowerCase();
    if (!(el.placeholder ?? "").toLowerCase().includes(needle)) return false;
  }
  if (loc.label) {
    const needle = loc.label.toLowerCase();
    const hay = `${el.label ?? ""} ${el.name} ${el.placeholder ?? ""}`.toLowerCase();
    if (!hay.includes(needle)) return false;
  }
  if (loc.text) {
    const needle = loc.text.toLowerCase();
    if (!el.name.toLowerCase().includes(needle)) return false;
  }
  return true;
}

/**
 * Resolves either a snapshot ref (`@e3`, `@f1e2`) or a live semantic locator
 * (`{ role, name, placeholder, text, css, label, index }`) between batch steps.
 */
export async function resolveTarget(
  tab: TabController,
  target: TargetSpec,
  opts: { allowRefresh?: boolean } = {}
): Promise<ResolvedTarget> {
  if (typeof target === "string") {
    const trimmed = target.trim();
    // Ref format: @e12 or @f1e3
    if (trimmed.startsWith("@")) {
      let el = tab.refMap.get(trimmed);
      if (!el && opts.allowRefresh !== false) {
        await extractPageSnapshot(tab, { scope: "auto" });
        el = tab.refMap.get(trimmed);
      }
      if (!el) {
        throw new Error(
          `Element ref "${trimmed}" not found in current page snapshot. Call browser_inspect or use a semantic locator.`
        );
      }
      const handles = getFrameHandles(tab, el.frameIndex);
      return {
        label: `${el.ref} ${el.role} "${el.name}"`,
        frameIndex: el.frameIndex,
        session: handles.session,
        isolated: handles.isolated,
        cssPath: el.cssPath,
        backendNodeId: el.backendNodeId,
        ref: el.ref,
        element: el,
      };
    }

    // Raw CSS selector shorthand
    return {
      label: `css(${trimmed})`,
      frameIndex: 0,
      session: tab.session,
      isolated: tab.isolated,
      cssPath: trimmed,
    };
  }

  // Direct CSS locator
  if (target.css) {
    return {
      label: `css(${target.css})`,
      frameIndex: 0,
      session: tab.session,
      isolated: tab.isolated,
      cssPath: target.css,
    };
  }

  // Live isolated-world semantic lookup (fast ~3-8ms, works mid-batch without full digest!)
  const needle = target.name?.trim().toLowerCase() ?? "";
  const word = new RegExp("\\b" + needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\b");
  const liveMatch = await tab.isolated.evaluate<{
    cssPath: string;
    role: string;
    name: string;
  } | null>(
    `(() => {
      const loc = ${JSON.stringify(target)};
      const wantRole = (loc.role || "").toLowerCase();
      const wantName = ${JSON.stringify(needle)};
      const word = new RegExp(${JSON.stringify(word.source)});
      const wantPh = (loc.placeholder || "").toLowerCase();
      const wantLabel = (loc.label || "").toLowerCase();
      const wantText = (loc.text || "").toLowerCase();
      const wantIndex = typeof loc.index === "number" ? loc.index : 0;

      function isVis(el) {
        if (typeof el.checkVisibility === "function") {
          try { if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false; } catch {}
        }
        const r = el.getBoundingClientRect();
        return r.width >= 2 && r.height >= 2;
      }

      function inferRole(el) {
        const r = el.getAttribute("role");
        if (r) return r.toLowerCase();
        const t = el.tagName;
        if (t === "A") return "link";
        if (t === "BUTTON" || t === "SUMMARY") return "button";
        if (t === "SELECT") return "combobox";
        if (t === "TEXTAREA") return "textbox";
        if (t === "INPUT") {
          const it = (el.type || "text").toLowerCase();
          if (it === "file") return "file";
          if (it === "checkbox") return "checkbox";
          if (it === "radio") return "radio";
          if (it === "submit" || it === "button" || it === "reset") return "button";
          if (it === "search") return "searchbox";
          return "textbox";
        }
        if (el.isContentEditable) return "textbox";
        return "";
      }

      function getLabel(el) {
        const aria = el.getAttribute("aria-label") || "";
        if (aria.trim()) return aria.trim();
        if (el.id) {
          const l = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
          if (l && l.innerText) return l.innerText.trim();
        }
        const pl = el.closest("label");
        if (pl && (el.tagName === "INPUT" || el.tagName === "SELECT" || el.tagName === "TEXTAREA")) {
          if (pl.innerText) return pl.innerText.trim();
        }
        if (el.tagName === "INPUT" && (el.type === "submit" || el.type === "button") && el.value) {
          return el.value.trim();
        }
        return (el.innerText || el.textContent || el.getAttribute("title") || "").replace(/\\s+/g, " ").trim().slice(0, 140);
      }

      function cssPath(el) {
        if (el.id && /^[A-Za-z_][\\w:-]*$/.test(el.id)) {
          try {
            if (document.querySelectorAll("#" + CSS.escape(el.id)).length === 1) return "#" + CSS.escape(el.id);
          } catch {}
        }
        const parts = [];
        let cur = el;
        let depth = 0;
        while (cur && cur.nodeType === 1 && depth < 7) {
          let seg = cur.tagName.toLowerCase();
          if (cur.id && /^[A-Za-z_][\\w:-]*$/.test(cur.id)) {
            parts.unshift("#" + CSS.escape(cur.id));
            break;
          }
          const p = cur.parentElement;
          if (p) {
            let idx = 1;
            let s = cur.previousElementSibling;
            while (s) { if (s.tagName === cur.tagName) idx++; s = s.previousElementSibling; }
            if (idx > 1) seg += ":nth-of-type(" + idx + ")";
          }
          parts.unshift(seg);
          cur = p;
          depth++;
        }
        return parts.join(" > ");
      }

      const selector = wantPh || wantLabel
        ? "input, textarea, select, [contenteditable=true], [role=textbox], [role=searchbox], [role=combobox], button, a[href], [role]"
        : "a[href], button, input, textarea, select, summary, [role], [contenteditable=true], [tabindex], [onclick], div, span";

      const matches = [];
      const all = document.querySelectorAll(selector);
      for (const el of all) {
        if ((el.tagName === "DIV" || el.tagName === "SPAN") && !wantText && !el.getAttribute("role")) continue;
        if (!isVis(el)) continue;
        const role = inferRole(el);
        const name = getLabel(el);
        const ph = (el.placeholder || "").toLowerCase();
        const nameLow = name.toLowerCase();

        if (wantRole && role !== wantRole) continue;
        if (wantPh && !ph.includes(wantPh)) continue;
        if (wantName && !nameLow.includes(wantName)) continue;
        if (wantLabel && !nameLow.includes(wantLabel) && !ph.includes(wantLabel)) continue;
        if (wantText) {
          const txt = (el.innerText || "").replace(/\\s+/g, " ").trim().toLowerCase();
          if (!txt.includes(wantText)) continue;
          // Prefer leaf-ish elements over huge wrappers
          if (txt.length > wantText.length + 120 && el.childElementCount > 3) continue;
        }

        const rank = wantName
          ? (nameLow === wantName ? 2 : word.test(nameLow) ? 1 : 0)
          : Number(Boolean(wantPh) && ph === wantPh);
        matches.push({ el, role: role || el.tagName.toLowerCase(), name, rank });
      }

      matches.sort((a, b) => b.rank - a.rank);
      const picked = matches[wantIndex];
      if (!picked) return null;
      return { cssPath: cssPath(picked.el), role: picked.role, name: picked.name };
    })()`
  );

  if (liveMatch) {
    return {
      label: `${liveMatch.role} "${liveMatch.name}"`,
      frameIndex: 0,
      session: tab.session,
      isolated: tab.isolated,
      cssPath: liveMatch.cssPath,
    };
  }

  // Fallback: refresh full snapshot including OOPIFs and match against extracted elements
  if (opts.allowRefresh !== false) {
    const { snapshot } = await extractPageSnapshot(tab, { scope: "full" });
    const hits = snapshot.elements.filter((el) => matchesLocator(el, target));
    if (needle) {
      const rank = (el: ExtractedElement) => {
        const names = [el.name, el.label ?? ""].map((value) => value.trim().toLowerCase());
        return names.includes(needle) ? 2 : names.some((value) => word.test(value)) ? 1 : 0;
      };
      hits.sort((a, b) => rank(b) - rank(a));
    }
    const picked = hits[target.index ?? 0];
    if (picked) {
      const handles = getFrameHandles(tab, picked.frameIndex);
      return {
        label: `${picked.ref} ${picked.role} "${picked.name}"`,
        frameIndex: picked.frameIndex,
        session: handles.session,
        isolated: handles.isolated,
        cssPath: picked.cssPath,
        backendNodeId: picked.backendNodeId,
        ref: picked.ref,
        element: picked,
      };
    }
  }

  throw new Error(`Could not locate target matching ${JSON.stringify(target)}`);
}
