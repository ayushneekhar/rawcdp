export interface ExtractedElement {
  ref: string; // "@e1" or "@f1e3"
  frameIndex: number; // 0 = main frame, 1+ = child frame index
  frameId?: string;
  sessionId?: string;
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
  closedShadow?: boolean;
  backendNodeId?: number;
  cssPath?: string;
  rect: { x: number; y: number; width: number; height: number };
}

export interface PageDigestSnapshot {
  timestamp: number;
  url: string;
  title: string;
  scope: string;
  collapsedSummary: string[];
  headings: Array<{ level: string; text: string }>;
  alerts: string[];
  elements: ExtractedElement[];
  webMcpTools: Array<{ name: string; description: string; frameId?: string }>;
  frameCount: number;
  extractionMs: number;
  source: "isolated-js" | "hybrid-cdp";
}

function elementKey(el: ExtractedElement): string {
  // Stable structural identity across re-renders / ref renumbering
  const base = `${el.frameIndex}|${el.role}|${el.tag}|${el.cssPath || ""}|${el.href || ""}|${el.placeholder || ""}`;
  return el.cssPath ? base : `${base}|${el.name.slice(0, 60)}`;
}

export function formatElementLine(el: ExtractedElement): string {
  const parts: string[] = [el.ref, el.role];
  if (el.name) parts.push(`"${truncate(el.name, 90)}"`);
  if (el.placeholder && el.placeholder !== el.name) {
    parts.push(`placeholder="${truncate(el.placeholder, 50)}"`);
  }
  if (el.value !== undefined && el.value !== "" && el.type !== "password") {
    parts.push(`val="${truncate(el.value, 60)}"`);
  } else if (el.type === "password" && el.value) {
    parts.push(`val="***"`);
  }
  if (el.href) {
    parts.push(`-> ${truncate(el.href, 90)}`);
  }
  const flags: string[] = [];
  if (el.disabled) flags.push("disabled");
  if (el.checked === true) flags.push("checked");
  if (el.selected === true) flags.push("selected");
  if (el.expanded === true) flags.push("expanded");
  if (el.expanded === false) flags.push("collapsed");
  if (el.required) flags.push("required");
  if (el.nonAriaClickable) flags.push("clickable");
  if (flags.length > 0) parts.push(`[${flags.join(",")}]`);
  return parts.join(" ");
}

function truncate(s: string, max: number): string {
  const clean = s.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max - 1)}…`;
}

export function renderDigest(snap: PageDigestSnapshot, maxChars = 6000): string {
  const lines: string[] = [];
  lines.push(`# ${snap.title || "(untitled)"} | ${snap.url}`);

  if (snap.collapsedSummary.length > 0) {
    lines.push(`[collapsed: ${snap.collapsedSummary.join(", ")} — inspect(scope="full") to expand]`);
  }

  if (snap.webMcpTools.length > 0) {
    const names = snap.webMcpTools
      .map((t) => `${t.name}${t.description ? ` (${truncate(t.description, 50)})` : ""}`)
      .join("; ");
    lines.push(`[WebMCP tools: ${names}]`);
  }

  for (const alert of snap.alerts.slice(0, 5)) {
    lines.push(`! alert "${truncate(alert, 140)}"`);
  }

  for (const h of snap.headings.slice(0, 12)) {
    lines.push(`${h.level} "${truncate(h.text, 100)}"`);
  }

  let charCount = lines.reduce((acc, l) => acc + l.length + 1, 0);
  let omitted = 0;

  for (const el of snap.elements) {
    const line = formatElementLine(el);
    if (charCount + line.length + 1 > maxChars - 80) {
      omitted++;
      continue;
    }
    lines.push(line);
    charCount += line.length + 1;
  }

  if (omitted > 0) {
    lines.push(`... (+${omitted} more elements truncated at max_chars=${maxChars})`);
  }

  return lines.join("\n");
}

export interface DiffContext {
  dialogs?: string[];
  popups?: Array<{ tabId: string; url: string }>;
  downloads?: Array<{ path?: string; filename: string; sizeBytes?: number; sha256?: string }>;
}

/**
 * Compact inline `+` / `-` / `~` structural diff between previous and current page snapshots.
 * Returns ONLY what changed (URL, title, alerts, dialogs, popups, downloads, added/removed/changed refs).
 */
export function renderDiff(
  prev: PageDigestSnapshot | undefined,
  next: PageDigestSnapshot,
  ctx: DiffContext = {},
  maxChars = 6000
): string {
  if (!prev) {
    const extras = renderExtras(ctx);
    const body = renderDigest(next, Math.max(500, maxChars - extras.length));
    return extras ? `${extras}\n${body}` : body;
  }

  const lines: string[] = [];

  if (prev.url !== next.url) {
    lines.push(`URL: ${prev.url} -> ${next.url}`);
  }
  if (prev.title !== next.title) {
    lines.push(`TITLE: "${truncate(next.title, 100)}"`);
  }

  const extraText = renderExtras(ctx);
  if (extraText) lines.push(extraText);

  // New alerts / toasts
  const prevAlerts = new Set(prev.alerts);
  for (const a of next.alerts) {
    if (!prevAlerts.has(a)) {
      lines.push(`+ alert "${truncate(a, 140)}"`);
    }
  }

  // If URL changed to a completely different page/origin/path, show compact digest of the new page
  const majorNav = isMajorNavigation(prev.url, next.url);
  if (majorNav) {
    const header = lines.join("\n");
    const budget = Math.max(800, maxChars - header.length - 4);
    const digest = renderDigest(next, budget);
    return header ? `${header}\n${digest}` : digest;
  }

  const prevMap = new Map<string, ExtractedElement>();
  const prevOrder: string[] = [];
  for (const el of prev.elements) {
    let k = elementKey(el);
    let suffix = 0;
    while (prevMap.has(k)) k = `${elementKey(el)}#${++suffix}`;
    prevMap.set(k, el);
    prevOrder.push(k);
  }

  const nextMap = new Map<string, ExtractedElement>();
  const added: ExtractedElement[] = [];
  const changed: Array<{ prev: ExtractedElement; next: ExtractedElement }> = [];
  let unchanged = 0;

  for (const el of next.elements) {
    let k = elementKey(el);
    let suffix = 0;
    while (nextMap.has(k)) k = `${elementKey(el)}#${++suffix}`;
    nextMap.set(k, el);

    const oldEl = prevMap.get(k);
    if (!oldEl) {
      added.push(el);
    } else if (hasMeaningfulChange(oldEl, el)) {
      changed.push({ prev: oldEl, next: el });
    } else {
      unchanged++;
    }
  }

  const removed: ExtractedElement[] = [];
  for (const k of prevOrder) {
    if (!nextMap.has(k)) {
      removed.push(prevMap.get(k)!);
    }
  }

  // Also check new headings
  const prevHeadings = new Set(prev.headings.map((h) => `${h.level}:${h.text}`));
  for (const h of next.headings) {
    if (!prevHeadings.has(`${h.level}:${h.text}`)) {
      lines.push(`+ ${h.level} "${truncate(h.text, 100)}"`);
    }
  }

  const totalChanges = added.length + removed.length + changed.length;
  if (totalChanges === 0) {
    lines.push(`DIFF (0 changed, ${unchanged} unchanged)`);
    return lines.join("\n");
  }

  lines.push(
    `DIFF (+${added.length} -${removed.length} ~${changed.length}, ${unchanged} unchanged):`
  );

  let chars = lines.reduce((a, l) => a + l.length + 1, 0);
  let omitted = 0;

  const pushLine = (l: string) => {
    if (chars + l.length + 1 > maxChars - 80) {
      omitted++;
      return;
    }
    lines.push(l);
    chars += l.length + 1;
  };

  for (const c of changed) {
    pushLine(`~ ${formatElementLine(c.next)}`);
  }
  for (const a of added) {
    pushLine(`+ ${formatElementLine(a)}`);
  }
  for (const r of removed) {
    pushLine(`- ${formatElementLine(r)}`);
  }

  if (omitted > 0) {
    lines.push(`... (+${omitted} more diff entries truncated at max_chars=${maxChars})`);
  }

  return lines.join("\n");
}

function renderExtras(ctx: DiffContext): string {
  const parts: string[] = [];
  if (ctx.dialogs) {
    for (const d of ctx.dialogs) parts.push(`DIALOG ${d}`);
  }
  if (ctx.popups) {
    for (const p of ctx.popups) parts.push(`POPUP OPENED: tab_id=${p.tabId} url=${p.url}`);
  }
  if (ctx.downloads) {
    for (const dl of ctx.downloads) {
      const sizeStr =
        dl.sizeBytes !== undefined ? `${(dl.sizeBytes / 1024).toFixed(1)} KB` : "unknown size";
      const hashStr = dl.sha256 ? `, sha256:${dl.sha256.slice(0, 12)}...` : "";
      parts.push(`DOWNLOAD COMPLETED: ${dl.path ?? dl.filename} (${sizeStr}${hashStr})`);
    }
  }
  return parts.join("\n");
}

function hasMeaningfulChange(a: ExtractedElement, b: ExtractedElement): boolean {
  return (
    a.name !== b.name ||
    a.value !== b.value ||
    a.disabled !== b.disabled ||
    a.checked !== b.checked ||
    a.selected !== b.selected ||
    a.expanded !== b.expanded ||
    a.href !== b.href
  );
}

function isMajorNavigation(prevUrl: string, nextUrl: string): boolean {
  if (prevUrl === nextUrl) return false;
  try {
    const a = new URL(prevUrl);
    const b = new URL(nextUrl);
    if (a.origin !== b.origin) return true;
    if (a.pathname !== b.pathname) return true;
    return false;
  } catch {
    return true;
  }
}
