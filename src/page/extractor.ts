import type { TabController } from "../browser/tab.ts";
import type { ExtractedElement, PageDigestSnapshot } from "./diff.ts";
import { safeCompileRegex } from "./secret.ts";

interface RawWalkerOutput {
  url: string;
  title: string;
  scopeUsed: string;
  collapsedSummary: string[];
  headings: Array<{ level: string; text: string }>;
  alerts: string[];
  bodySnippet: string;
  hasClosedShadowCandidates: boolean;
  elements: Array<{
    tag: string;
    role: string;
    name: string;
    placeholder?: string;
    label?: string;
    value?: string;
    href?: string;
    type?: string;
    checked?: boolean;
    disabled?: boolean;
    expanded?: boolean;
    selected?: boolean;
    required?: boolean;
    inMain?: boolean;
    nonAriaClickable?: boolean;
    cssPath: string;
    rect: { x: number; y: number; width: number; height: number };
  }>;
}

/**
 * In-page isolated-world DOM + open Shadow DOM interactive walker.
 * Runs entirely inside Blink in ~10-25ms, pruning decorative noise and collapsing
 * chrome landmarks before serializing back over CDP (zero Runtime.enable).
 */
function buildWalkerExpression(scope: string, maxElements = 260): string {
  return `(() => {
    const scopeArg = ${JSON.stringify(scope)};
    const MAX_ELS = ${maxElements};

    const INTERACTIVE_TAGS = new Set(["A", "BUTTON", "INPUT", "SELECT", "TEXTAREA", "SUMMARY"]);
    const INTERACTIVE_ROLES = new Set([
      "button", "link", "textbox", "searchbox", "combobox", "listbox", "option",
      "checkbox", "radio", "switch", "tab", "menuitem", "menuitemcheckbox",
      "menuitemradio", "slider", "spinbutton", "treeitem", "gridcell", "row"
    ]);
    const CHROME_TAGS = new Set(["HEADER", "NAV", "FOOTER", "ASIDE"]);
    const CHROME_ROLES = new Set(["banner", "navigation", "contentinfo", "complementary"]);
    const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "SVG", "PATH", "META", "LINK", "HEAD"]);

    function isVisible(el) {
      if (typeof el.checkVisibility === "function") {
        try {
          if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
        } catch {}
      }
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) return false;
      if (r.bottom < -2000 || r.top > 25000) return false;
      return true;
    }

    function computeLocalCssPath(el, rootDoc) {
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

    function cleanText(raw, maxLen) {
      if (!raw) return "";
      const s = raw.replace(/\\s+/g, " ").trim();
      return s.length > maxLen ? s.slice(0, maxLen) : s;
    }

    function getAccessibleName(el) {
      const aria = el.getAttribute("aria-label");
      if (aria && aria.trim()) return aria.trim().slice(0, 120);
      const labelledBy = el.getAttribute("aria-labelledby");
      if (labelledBy) {
        const txt = labelledBy.split(/\\s+/).map(id => document.getElementById(id)?.textContent || "").join(" ").replace(/\\s+/g, " ").trim();
        if (txt) return txt.slice(0, 120);
      }
      if (el.id && (el.tagName === "INPUT" || el.tagName === "SELECT" || el.tagName === "TEXTAREA")) {
        const lbl = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
        if (lbl && lbl.textContent) {
          const lt = cleanText(lbl.textContent, 120);
          if (lt) return lt;
        }
      }
      if (el.tagName === "INPUT" || el.tagName === "SELECT" || el.tagName === "TEXTAREA") {
        const parentLabel = el.closest("label");
        if (parentLabel && parentLabel.textContent) {
          const lt = cleanText(parentLabel.textContent, 120);
          if (lt) return lt;
        }
      }
      if (el.tagName === "INPUT") {
        const t = (el.type || "").toLowerCase();
        if ((t === "submit" || t === "button" || t === "reset") && el.value) {
          return String(el.value).trim().slice(0, 120);
        }
        if (el.placeholder) return String(el.placeholder).trim().slice(0, 120);
        if (el.name) return String(el.name).trim().slice(0, 120);
      }
      const text = cleanText(el.textContent, 120);
      if (text) return text;
      const img = el.querySelector("img[alt]");
      if (img) {
        const alt = img.getAttribute("alt");
        if (alt && alt.trim()) return alt.trim().slice(0, 120);
      }
      const title = el.getAttribute("title");
      if (title && title.trim()) return title.trim().slice(0, 120);
      return "";
    }

    function inferRole(el) {
      const explicit = el.getAttribute("role");
      if (explicit) return explicit.toLowerCase();
      const tag = el.tagName;
      if (tag === "A") return "link";
      if (tag === "BUTTON") return "button";
      if (tag === "SELECT") return "combobox";
      if (tag === "TEXTAREA") return "textbox";
      if (tag === "SUMMARY") return "button";
      if (tag === "INPUT") {
        const t = (el.type || "text").toLowerCase();
        if (t === "file") return "file";
        if (t === "checkbox") return "checkbox";
        if (t === "radio") return "radio";
        if (t === "submit" || t === "button" || t === "reset") return "button";
        if (t === "search") return "searchbox";
        if (t === "range") return "slider";
        if (t === "number") return "spinbutton";
        return "textbox";
      }
      if (el.isContentEditable) return "textbox";
      return "button";
    }

    // Determine scoping root
    let root = document.body || document.documentElement;
    let scopeUsed = "full";
    const collapsedSummary = [];

    if (scopeArg === "auto") {
      // Only auto-scope to genuine blocking modals (dialog[open] or aria-modal="true") that contain interactive controls;
      // ignore non-modal corner toasts/chat/cookie banners with role="dialog" so main page content isn't hidden.
      const openDialog = Array.from(document.querySelectorAll('dialog[open], [role="dialog"][aria-modal="true"], [role="alertdialog"]'))
        .reverse()
        .find((d) => isVisible(d) && d.querySelector("iframe, button, a[href], input, select, textarea, [role=button], [role=link]"));
      if (openDialog) {
        root = openDialog;
        scopeUsed = "dialog";
      } else {
        const mainEl = document.querySelector('main, [role="main"]');
        if (mainEl && isVisible(mainEl) && (mainEl.textContent || "").trim().length > 20) {
          root = mainEl;
          scopeUsed = "main";
        }
      }
    } else if (scopeArg === "main") {
      const mainEl = document.querySelector('main, [role="main"]');
      if (mainEl && isVisible(mainEl)) {
        root = mainEl;
        scopeUsed = "main";
      }
    } else if (scopeArg && scopeArg !== "full") {
      try {
        const custom = document.querySelector(scopeArg);
        if (custom) {
          root = custom;
          scopeUsed = scopeArg;
        }
      } catch {}
    }

    // Count collapsed chrome landmarks when scoped to main/dialog
    if (scopeUsed === "main" || scopeUsed === "dialog") {
      const counts = {};
      for (const lm of document.querySelectorAll('header, nav, footer, aside, [role="banner"], [role="navigation"], [role="contentinfo"], [role="complementary"]')) {
        if (root.contains(lm) || !isVisible(lm)) continue;
        const kind = lm.getAttribute("role") || lm.tagName.toLowerCase();
        const interactives = lm.querySelectorAll("a[href], button, input, [role=button], [role=link]").length;
        if (interactives > 0) counts[kind] = (counts[kind] || 0) + interactives;
      }
      for (const [k, v] of Object.entries(counts)) {
        collapsedSummary.push(k + "(" + v + ")");
      }
    }

    const headings = [];
    const alerts = [];
    const elements = [];
    let hasClosedShadowCandidates = false;

    const visited = new WeakSet();

    function walk(node, ancestorInteractive) {
      if (!node || elements.length >= MAX_ELS) return;
      if (node.nodeType === 1) {
        const el = node;
        if (visited.has(el)) return;
        visited.add(el);

        const tag = el.tagName;
        if (SKIP_TAGS.has(tag)) return;

        // Detect custom elements that might host closed Shadow DOM
        if (tag.includes("-") && !el.shadowRoot && el.childNodes.length === 0) {
          hasClosedShadowCandidates = true;
        }

        // Skip collapsed chrome landmarks if we fell back to body on auto
        if (scopeArg === "auto" && scopeUsed === "full" && (CHROME_TAGS.has(tag) || CHROME_ROLES.has(el.getAttribute("role") || ""))) {
          if (isVisible(el)) {
            const count = el.querySelectorAll("a[href], button, input, [role=button], [role=link]").length;
            if (count > 8) {
              collapsedSummary.push((el.getAttribute("role") || tag.toLowerCase()) + "(" + count + ")");
              return;
            }
          }
        }

        const roleAttr = (el.getAttribute("role") || "").toLowerCase();
        if ((roleAttr === "alert" || roleAttr === "status" || el.getAttribute("aria-live")) && alerts.length < 8) {
          const atxt = cleanText(el.textContent, 160);
          if (atxt && atxt.length > 2 && isVisible(el)) {
            alerts.push(atxt);
          }
        }

        if ((tag === "H1" || tag === "H2" || tag === "H3") && headings.length < 15) {
          const htxt = cleanText(el.textContent, 120);
          if (htxt && isVisible(el)) headings.push({ level: tag.toLowerCase(), text: htxt });
        }

        const isSemanticInteractive =
          (tag === "A" && el.hasAttribute("href")) ||
          (INTERACTIVE_TAGS.has(tag) && tag !== "A") ||
          INTERACTIVE_ROLES.has(roleAttr) ||
          el.isContentEditable ||
          (el.hasAttribute("tabindex") && el.getAttribute("tabindex") !== "-1");

        let isNonAriaClickable = false;
        if (!isSemanticInteractive && !ancestorInteractive && (tag === "DIV" || tag === "SPAN" || tag === "LI" || tag === "LABEL")) {
          if (el.hasAttribute("onclick") || el.getAttribute("data-action")) {
            isNonAriaClickable = true;
          } else if (el.childElementCount <= 2 && el.parentElement && el.parentElement.tagName !== "P") {
            // Fast zero-layout pre-check before touching getComputedStyle
            const rawTxt = el.textContent;
            if (rawTxt && rawTxt.length > 0 && rawTxt.length <= 70) {
              const trimmed = rawTxt.trim();
              if (trimmed.length > 0 && trimmed.length <= 60 && getComputedStyle(el).cursor === "pointer") {
                isNonAriaClickable = true;
              }
            }
          }
        }

        let collected = false;
        // Hidden file inputs are actionable through DOM.setFileInputFiles.
        if ((isSemanticInteractive || isNonAriaClickable) && (isVisible(el) || (tag === "INPUT" && el.type === "file"))) {
          const r = el.getBoundingClientRect();
          const role = inferRole(el);
          const name = getAccessibleName(el);
          const isInput = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
          if (name || isInput || el.isContentEditable || role === "checkbox" || role === "radio" || role === "switch") {
            const item = {
              tag: tag.toLowerCase(),
              role,
              name,
              cssPath: computeCssPath(el),
              rect: {
                x: Math.round(r.x),
                y: Math.round(r.y),
                width: Math.round(r.width),
                height: Math.round(r.height),
              },
            };
            if (el.placeholder) item.placeholder = String(el.placeholder).slice(0, 80);
            if (tag === "INPUT") {
              item.type = (el.type || "text").toLowerCase();
              if (item.type === "checkbox" || item.type === "radio") {
                item.checked = Boolean(el.checked);
              } else if (item.type !== "file" && el.value) {
                item.value = item.type === "password" ? "***" : String(el.value).slice(0, 80);
              }
            } else if (tag === "TEXTAREA" && el.value) {
              item.value = String(el.value).slice(0, 80);
            } else if (tag === "SELECT") {
              const selOpt = el.options && el.selectedIndex >= 0 ? el.options[el.selectedIndex] : null;
              if (selOpt) item.value = (selOpt.text || selOpt.value || "").trim().slice(0, 80);
            }
            if (tag === "A" && el.getAttribute("href")) {
              const href = el.getAttribute("href");
              if (href && !href.startsWith("javascript:")) item.href = href.slice(0, 140);
            }
            if (el.disabled || el.getAttribute("aria-disabled") === "true") item.disabled = true;
            if (el.getAttribute("aria-checked") === "true") item.checked = true;
            if (el.getAttribute("aria-selected") === "true") item.selected = true;
            const exp = el.getAttribute("aria-expanded");
            if (exp === "true") item.expanded = true;
            else if (exp === "false") item.expanded = false;
            if (el.required || el.getAttribute("aria-required") === "true") item.required = true;
            if (isNonAriaClickable) item.nonAriaClickable = true;

            elements.push(item);
            collected = true;
          }
        }

        // Pierce open Shadow DOM automatically
        if (el.shadowRoot) {
          for (const ch of el.shadowRoot.children) {
            walk(ch, ancestorInteractive || collected);
          }
        }

        // Recurse into children (skip nested text inside already-collected leaf buttons/links)
        if (!(collected && (tag === "BUTTON" || tag === "A" || tag === "OPTION"))) {
          for (let ch = el.firstElementChild; ch; ch = ch.nextElementSibling) {
            walk(ch, ancestorInteractive || collected);
          }
        }
      }
    }

    walk(root, false);

    // Zero-layout fast text snippet for challenge detection (avoids expensive full-doc innerText layout)
    let bodySnippet = "";
    const tw = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT);
    while (bodySnippet.length < 1200) {
      const n = tw.nextNode();
      if (!n) break;
      const pTag = n.parentElement && n.parentElement.tagName;
      if (pTag === "SCRIPT" || pTag === "STYLE" || pTag === "NOSCRIPT") continue;
      const t = (n.nodeValue || "").trim();
      if (t) bodySnippet += (bodySnippet ? " " : "") + t;
    }
    bodySnippet = bodySnippet.slice(0, 1200);

    return {
      url: location.href,
      title: document.title || "",
      scopeUsed,
      collapsedSummary,
      headings,
      alerts: Array.from(new Set(alerts)),
      bodySnippet,
      hasClosedShadowCandidates,
      elements,
    };
  })()`;
}

/**
 * Selective closed-Shadow DOM augmentation via CDP DOM.getDocument({ pierce: true }) + Accessibility.queryAXTree.
 * Only called when closed-shadow custom element candidates are detected or explicitly requested.
 */
async function augmentClosedShadowElements(
  tab: TabController,
  existingCount: number
): Promise<ExtractedElement[]> {
  try {
    const ax = await tab.session.send<{
      nodes?: Array<{
        backendDOMNodeId?: number;
        role?: { value?: string };
        name?: { value?: string };
        ignored?: boolean;
      }>;
    }>("Accessibility.queryAXTree", { accessibleName: "" }, 4000).catch(() => ({ nodes: [] }));

    const nodes = ax.nodes ?? [];
    if (nodes.length === 0) return [];

    const interactive = new Set([
      "button",
      "link",
      "textbox",
      "searchbox",
      "combobox",
      "checkbox",
      "radio",
      "switch",
      "tab",
    ]);
    const added: ExtractedElement[] = [];
    let idx = existingCount;

    for (const n of nodes) {
      if (n.ignored || !n.backendDOMNodeId) continue;
      const role = String(n.role?.value ?? "").toLowerCase();
      const name = String(n.name?.value ?? "").trim();
      if (!interactive.has(role) || !name) continue;
      if (added.length >= 30) break;

      // Get box model quickly; skip invisible nodes
      const box = await tab.session
        .send<{ model?: { content?: number[] } }>(
          "DOM.getBoxModel",
          { backendNodeId: n.backendDOMNodeId },
          1500
        )
        .catch(() => null);
      const quad = box?.model?.content;
      if (!quad || quad.length < 8) continue;
      const x = Math.round(Math.min(quad[0]!, quad[2]!, quad[4]!, quad[6]!));
      const y = Math.round(Math.min(quad[1]!, quad[3]!, quad[5]!, quad[7]!));
      const width = Math.round(Math.max(quad[0]!, quad[2]!, quad[4]!, quad[6]!) - x);
      const height = Math.round(Math.max(quad[1]!, quad[3]!, quad[5]!, quad[7]!) - y);
      if (width < 2 || height < 2) continue;

      idx++;
      added.push({
        ref: `@e${idx}`,
        frameIndex: 0,
        sessionId: tab.sessionId,
        tag: role,
        role,
        name,
        closedShadow: true,
        backendNodeId: n.backendDOMNodeId,
        rect: { x, y, width, height },
      });
    }
    return added;
  } catch {
    return [];
  }
}

export interface ExtractSnapshotResult {
  snapshot: PageDigestSnapshot;
  bodySnippet: string;
}

/**
 * Hybrid 15-25ms Extractor:
 * 1. Isolated-world JS walker on main frame (+ open Shadow DOM + non-ARIA cursor:pointer clickables)
 * 2. Parallel isolated-world walk on each local or out-of-process child frame (`@fNeM`)
 * 3. Selective CDP closed-Shadow fallback only when closed shadow candidates are present
 */
export async function extractPageSnapshot(
  tab: TabController,
  opts: { scope?: string; maxElements?: number; pierceClosedShadow?: boolean } = {}
): Promise<ExtractSnapshotResult> {
  const t0 = performance.now();
  const scope = opts.scope ?? "auto";
  const maxElements = opts.maxElements ?? 240;

  const [mainRaw, frames] = await Promise.all([
    tab.isolated.evaluate<RawWalkerOutput>(buildWalkerExpression(scope, maxElements)),
    tab.childFrames(),
  ]);

  const elements: ExtractedElement[] = mainRaw.elements.map((el, i) => ({
    ...el,
    ref: `@e${i + 1}`,
    frameIndex: 0,
    sessionId: tab.sessionId,
  }));

  let source: "isolated-js" | "hybrid-cdp" = "isolated-js";

  const results = await Promise.allSettled(frames.map(async (frame) => {
    const raw = await frame.isolated.evaluate<RawWalkerOutput>(
      buildWalkerExpression("full", maxElements), { timeoutMs: 4000 }
    );
    return { frame, raw };
  }));
  for (const r of results) {
    if (r.status !== "fulfilled" || !r.value.raw) continue;
    const { frame, raw } = r.value;
    if (!tab.getChildFrame(frame.frameIndex)) continue;
    if (raw.elements.length > 0) source = "hybrid-cdp";
    raw.elements.forEach((el, idx) => {
      elements.push({
        ...el,
        ref: `@f${frame.frameIndex}e${idx + 1}`,
        frameIndex: frame.frameIndex,
        frameId: frame.frameId,
        sessionId: frame.sessionId,
      });
    });
  }

  // Selective closed Shadow DOM augmentation ONLY if needed
  if ((opts.pierceClosedShadow || mainRaw.hasClosedShadowCandidates) && elements.length < 40) {
    const extra = await augmentClosedShadowElements(tab, elements.length);
    if (extra.length > 0) {
      source = "hybrid-cdp";
      // Deduplicate by (role + name)
      const seen = new Set(elements.map((e) => `${e.role}|${e.name}`));
      for (const x of extra) {
        if (!seen.has(`${x.role}|${x.name}`)) {
          elements.push(x);
          seen.add(`${x.role}|${x.name}`);
        }
      }
    }
  }

  const webMcpTools = [...tab.webMcpTools.values()].map((t) => ({
    name: t.name,
    description: t.description,
    frameId: t.frameId,
  }));

  const snapshot: PageDigestSnapshot = {
    timestamp: Date.now(),
    url: mainRaw.url || tab.url,
    title: mainRaw.title || tab.title,
    scope: mainRaw.scopeUsed,
    collapsedSummary: mainRaw.collapsedSummary,
    headings: mainRaw.headings,
    alerts: mainRaw.alerts,
    elements,
    webMcpTools,
    frameCount: 1 + frames.length,
    extractionMs: Number((performance.now() - t0).toFixed(1)),
    source,
  };

  tab.updateSnapshot(snapshot);
  return { snapshot, bodySnippet: mainRaw.bodySnippet };
}

/**
 * Structured content extractors: text, markdown, table, links, find, webmcp.
 */
export async function extractStructuredContent(
  tab: TabController,
  mode: "text" | "markdown" | "table" | "links" | "find" | "webmcp",
  opts: { scope?: string; query?: string; maxChars?: number } = {}
): Promise<string> {
  const maxChars = opts.maxChars ?? 6000;

  if (mode === "webmcp") {
    const cdpTools = [...tab.webMcpTools.values()];
    const pageTools = await tab.isolated
      .evaluate<Array<{ name: string; description: string }>>(
        `(() => {
          try {
            const mc = navigator.modelContext;
            if (!mc) return [];
            const list = typeof mc.listTools === "function" ? mc.listTools() : [];
            return Array.isArray(list) ? list.map(t => ({ name: String(t.name || ""), description: String(t.description || "") })) : [];
          } catch { return []; }
        })()`
      )
      .catch(() => []);
    const combined = [
      ...cdpTools.map((t) => ({
        name: t.name,
        description: t.description,
        frameId: t.frameId,
        inputSchema: t.inputSchema,
      })),
      ...pageTools.filter((p) => !cdpTools.some((c) => c.name === p.name)),
    ];
    if (combined.length === 0) return "No WebMCP tools registered on this page.";
    return JSON.stringify(combined, null, 2).slice(0, maxChars);
  }

  if (mode === "find") {
    const query = opts.query ?? "";
    if (!query) throw new Error('browser_inspect view="find" requires a non-empty query');
    const snapRes = await extractPageSnapshot(tab, { scope: opts.scope ?? "full" });
    let re: RegExp;
    const regexLit = query.match(/^\/(.+)\/([gimsuy]*)$/);
    if (regexLit) {
      re = safeCompileRegex(regexLit[1]!, regexLit[2] || "i");
    } else {
      re = safeCompileRegex(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    }

    const hits: string[] = [];
    for (const el of snapRes.snapshot.elements) {
      const hay = `${el.name} ${el.placeholder ?? ""} ${el.value ?? ""} ${el.href ?? ""} ${el.role}`;
      if (re.test(hay)) {
        hits.push(`${el.ref} ${el.role} "${el.name}"${el.href ? ` -> ${el.href}` : ""}`);
      }
    }

    // Also search page text lines
    const textHits = await tab.isolated.evaluate<string[]>(
      `(() => {
        const re = new RegExp(${JSON.stringify(re.source)}, ${JSON.stringify(re.flags.replace("g", ""))});
        const lines = ((document.body && document.body.innerText) || "").split(/\\n+/).map(s => s.trim()).filter(Boolean);
        const out = [];
        for (const l of lines) {
          if (re.test(l)) {
            out.push(l.slice(0, 180));
            if (out.length >= 25) break;
          }
        }
        return out;
      })()`
    );

    const sections: string[] = [];
    sections.push(`# Find ${JSON.stringify(query)} | ${snapRes.snapshot.url}`);
    if (hits.length > 0) {
      sections.push(`Matching interactive refs (${hits.length}):\n${hits.slice(0, 40).join("\n")}`);
    }
    if (textHits.length > 0) {
      sections.push(`Matching text lines (${textHits.length}):\n${textHits.map((l) => `- ${l}`).join("\n")}`);
    }
    if (hits.length === 0 && textHits.length === 0) {
      sections.push("No matches found.");
    }
    return sections.join("\n\n").slice(0, maxChars);
  }

  if (mode === "links") {
    const links = await tab.isolated.evaluate<Array<{ text: string; href: string }>>(
      `(() => {
        const root = ${opts.scope && opts.scope !== "full" && opts.scope !== "auto" ? `document.querySelector(${JSON.stringify(opts.scope)}) || document.body` : `document.querySelector("main, [role=main]") || document.body`};
        const seen = new Set();
        const out = [];
        for (const a of root.querySelectorAll("a[href]")) {
          const href = a.href;
          if (!href || href.startsWith("javascript:") || seen.has(href)) continue;
          const text = (a.innerText || a.getAttribute("aria-label") || "").replace(/\\s+/g, " ").trim().slice(0, 100);
          if (!text) continue;
          seen.add(href);
          out.push({ text, href });
          if (out.length >= 120) break;
        }
        return out;
      })()`
    );
    return links
      .map((l) => `- [${l.text}](${l.href})`)
      .join("\n")
      .slice(0, maxChars);
  }

  if (mode === "table") {
    const tables = await tab.isolated.evaluate<Array<{ caption?: string; headers: string[]; rows: string[][] }>>(
      `(() => {
        const out = [];
        for (const tbl of document.querySelectorAll("table")) {
          const rows = Array.from(tbl.querySelectorAll("tr")).map(tr =>
            Array.from(tr.querySelectorAll("th, td")).map(c => (c.innerText || "").replace(/\\s+/g, " ").trim().slice(0, 120))
          ).filter(r => r.some(Boolean));
          if (rows.length === 0) continue;
          const headers = rows[0] || [];
          const body = rows.slice(1, 51);
          const cap = tbl.querySelector("caption")?.innerText?.trim();
          out.push({ caption: cap || undefined, headers, rows: body });
          if (out.length >= 10) break;
        }
        return out;
      })()`
    );
    if (tables.length === 0) return "No HTML tables found on page.";
    return JSON.stringify(tables, null, 2).slice(0, maxChars);
  }

  if (mode === "markdown") {
    const md = await tab.isolated.evaluate<string>(
      `(() => {
        const root = ${opts.scope && opts.scope !== "full" && opts.scope !== "auto" ? `document.querySelector(${JSON.stringify(opts.scope)}) || document.body` : `document.querySelector("article, main, [role=main]") || document.body`};
        const lines = ["# " + (document.title || ""), ""];
        const SKIP = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "NAV", "FOOTER", "ASIDE", "SVG"]);
        function visit(el) {
          if (!el || el.nodeType !== 1 || SKIP.has(el.tagName)) return;
          if (typeof el.checkVisibility === "function" && !el.checkVisibility()) return;
          const tag = el.tagName;
          if (/^H[1-6]$/.test(tag)) {
            const t = (el.innerText || "").replace(/\\s+/g, " ").trim();
            if (t) lines.push("#".repeat(Number(tag[1])) + " " + t, "");
            return;
          }
          if (tag === "P" || tag === "BLOCKQUOTE") {
            const t = (el.innerText || "").replace(/\\s+/g, " ").trim();
            if (t) lines.push((tag === "BLOCKQUOTE" ? "> " : "") + t, "");
            return;
          }
          if (tag === "LI") {
            const t = (el.innerText || "").replace(/\\s+/g, " ").trim();
            if (t) lines.push("- " + t);
            return;
          }
          if (tag === "PRE") {
            const t = (el.innerText || "").trim();
            if (t) lines.push("\`\`\`", t.slice(0, 1500), "\`\`\`", "");
            return;
          }
          for (const ch of el.children) visit(ch);
        }
        visit(root);
        return lines.join("\\n");
      })()`
    );
    return md.slice(0, maxChars);
  }

  // mode === "text" (clean Readability-style main text)
  const text = await tab.isolated.evaluate<string>(
    `(() => {
      const root = ${opts.scope && opts.scope !== "full" && opts.scope !== "auto" ? `document.querySelector(${JSON.stringify(opts.scope)}) || document.body` : `document.querySelector("article, main, [role=main]") || document.body`};
      if (!root) return "";
      const clone = root.cloneNode(true);
      for (const bad of clone.querySelectorAll("script, style, noscript, svg, nav, footer, aside")) {
        bad.remove();
      }
      return (clone.innerText || clone.textContent || "")
        .replace(/[ \\t]+/g, " ")
        .replace(/\\n{3,}/g, "\\n\\n")
        .trim();
    })()`
  );
  return `# ${tab.title || "(untitled)"} | ${tab.url}\n\n${text}`.slice(0, maxChars);
}

/**
 * Capture a compact JPEG screenshot (optionally with crisp Set-of-Mark @eN overlays
 * for <canvas>, maps, sliders, or visual verification).
 */
export async function captureScreenshot(
  tab: TabController,
  opts: { annotate?: boolean; quality?: number; fullPage?: boolean } = {}
): Promise<{ dataBase64: string; mimeType: string; bytes: number; annotatedRefs: number }> {
  const quality = opts.quality ?? (opts.annotate ? 65 : 70);
  let annotatedRefs = 0;

  if (opts.annotate) {
    const snap = tab.lastSnapshot ?? (await extractPageSnapshot(tab, { scope: "auto" })).snapshot;
    const boxes = snap.elements
      .filter((e) => e.frameIndex === 0 && e.rect.width > 0 && e.rect.height > 0)
      .slice(0, 80)
      .map((e) => ({ ref: e.ref, ...e.rect }));
    annotatedRefs = boxes.length;

    await tab.isolated.evaluate(
      `(() => {
        const prev = document.getElementById("__hp_som_overlay__");
        if (prev) prev.remove();
        const wrap = document.createElement("div");
        wrap.id = "__hp_som_overlay__";
        wrap.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:2147483647;";
        const items = ${JSON.stringify(boxes)};
        for (const it of items) {
          if (it.y + it.height < 0 || it.y > window.innerHeight) continue;
          const box = document.createElement("div");
          box.style.cssText = "position:fixed;border:1.5px solid #e11d48;box-sizing:border-box;left:" + it.x + "px;top:" + it.y + "px;width:" + it.width + "px;height:" + it.height + "px;";
          const lbl = document.createElement("span");
          lbl.textContent = it.ref;
          lbl.style.cssText = "position:absolute;left:0;top:-14px;background:#e11d48;color:#fff;font:700 10px/12px monospace;padding:1px 3px;border-radius:2px;white-space:nowrap;";
          box.appendChild(lbl);
          wrap.appendChild(box);
        }
        document.documentElement.appendChild(wrap);
      })()`
    );
  }

  try {
    const res = await tab.session.send<{ data: string }>("Page.captureScreenshot", {
      format: "jpeg",
      quality,
      fromSurface: true,
      captureBeyondViewport: Boolean(opts.fullPage),
    });
    const data = res.data ?? "";
    const bytes = Math.floor((data.length * 3) / 4);
    return { dataBase64: data, mimeType: "image/jpeg", bytes, annotatedRefs };
  } finally {
    if (opts.annotate) {
      await tab.isolated
        .evaluate(`document.getElementById("__hp_som_overlay__")?.remove()`)
        .catch(() => {});
    }
  }
}
