import { writeFileSync } from "node:fs";
import type { BrowserLifecycle } from "../browser/lifecycle.ts";
import { detectChallenge } from "../browser/stealth.ts";
import type { TabController } from "../browser/tab.ts";
import {
  clearFocusedInput,
  dispatchClick,
  dispatchDrag,
  dispatchHover,
  dispatchKeyPress,
  dispatchTypeText,
  dispatchWheel,
} from "../cdp/input.ts";
import type { BrowserMode } from "../config.ts";
import { ensureActionable } from "./actionability.ts";
import { renderDiff, renderDigest } from "./diff.ts";
import {
  captureScreenshot,
  extractPageSnapshot,
  extractStructuredContent,
} from "./extractor.ts";
import { extractDomain } from "./handoff.ts";
import {
  projectJson,
  summarizeJsonShape,
  type AssetBlockMode,
} from "./network.ts";
import type { TargetSpec } from "./resolver.ts";
import { uploadFiles } from "./upload.ts";
import {
  assertSafeNavigationUrl,
  readSandboxedSecretFile,
  SecretRedactor,
  validateOutputPath,
} from "./secret.ts";
import { waitForSmartSettle } from "./settle.ts";

export interface CaptureNetSpec {
  url_pattern: string;
  pick?: string;
  max_items?: number;
  max_chars?: number;
}

export type ActStep =
  | { op: "goto"; url: string; wait_until?: "domcontentloaded" | "load" | "quiet" }
  | { op: "click" | "dblclick"; target: TargetSpec; button?: "left" | "right" | "middle"; double?: boolean }
  | { op: "click_xy" | "dblclick_xy"; x: number; y: number; button?: "left" | "right" | "middle"; double?: boolean }
  | { op: "drag"; from: TargetSpec | [number, number]; to: TargetSpec | [number, number]; steps?: number }
  | { op: "type"; target: TargetSpec; text: string; clear?: boolean; submit?: boolean; keystrokes?: boolean }
  | { op: "type_secret"; target: TargetSpec; secret_file: string; clear?: boolean; submit?: boolean; keystrokes?: boolean }
  | { op: "press"; key: string }
  | { op: "select"; target: TargetSpec; value?: string; label?: string }
  | { op: "hover"; target: TargetSpec }
  | { op: "scroll"; direction?: "down" | "up" | "left" | "right"; pages?: number; target?: TargetSpec }
  | { op: "upload"; target: TargetSpec; files: string[] }
  | { op: "wait"; text?: string; url_contains?: string; selector?: string; ms?: number; timeout_ms?: number }
  | { op: "wait_net"; url_pattern: string; status?: number; timeout_ms?: number }
  | { op: "wait_download"; filename_pattern?: string; timeout_ms?: number }
  | { op: "capture_net"; url_pattern: string; pick?: string; max_items?: number; max_chars?: number }
  | { op: "extract"; mode?: "text" | "markdown" | "table" | "links" | "webmcp"; selector?: string; attr?: string; all?: boolean }
  | { op: "eval"; js: string }
  | { op: "back" }
  | { op: "forward" }
  | { op: "reload"; ignore_cache?: boolean }
  | { op: "screenshot"; annotate?: boolean; full_page?: boolean; save_to?: string };

export interface BrowserActInput {
  tab_id?: string;
  mode?: BrowserMode;
  steps: ActStep[];
  capture_net?: CaptureNetSpec;
  on_dialog?: { action: "accept" | "dismiss"; prompt_text?: string };
  return?: "diff" | "digest" | "net" | "net+diff" | "none";
  settle_ms?: number;
  max_chars?: number;
}

export interface ToolResult {
  text: string;
  image?: { dataBase64: string; mimeType: string };
  isError?: boolean;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForPageLoad(
  tab: TabController,
  waitUntil: "domcontentloaded" | "load" | "quiet" = "load",
  timeoutMs = 15_000
): Promise<void> {
  const eventName =
    waitUntil === "domcontentloaded" ? "Page.domContentEventFired" : "Page.loadEventFired";

  await new Promise<void>((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      unsub();
      resolve();
    };
    const unsub = tab.session.on(eventName, () => finish());
    const timer = setTimeout(finish, timeoutMs);
  });

  if (waitUntil === "quiet") {
    await waitForSmartSettle(tab, { maxSettleMs: 2000 });
  }
}

async function focusResolvedElement(tab: TabController, cssPath?: string, backendNodeId?: number, session = tab.session, isolated = tab.isolated): Promise<void> {
  if (backendNodeId) {
    await session.send("DOM.focus", { backendNodeId }, 3000).catch(() => {});
    return;
  }
  if (!cssPath) return;
  await isolated
    .evaluate(
      `(() => {
        const sel = ${JSON.stringify(cssPath)};
        let el = null;
        if (sel.includes(" >>> ")) {
          let root = document;
          for (const part of sel.split(" >>> ")) {
            el = root.querySelector(part.trim());
            if (!el) break;
            root = el.shadowRoot || el;
          }
        } else {
          el = document.querySelector(sel);
        }
        if (el && typeof el.focus === "function") el.focus();
      })()`
    )
    .catch(() => {});
}

function formatCapturedNet(
  tab: TabController,
  spec: CaptureNetSpec,
  sinceMs: number
): string {
  const entry = tab.network.latestMatching(spec.url_pattern, sinceMs);
  if (!entry) {
    return `NET: No captured XHR/fetch matching /${spec.url_pattern}/`;
  }
  const maxItems = spec.max_items ?? 20;
  const maxChars = spec.max_chars ?? 4000;
  let bodyStr: string;
  if (entry.json !== undefined) {
    const out = spec.pick
      ? projectJson(entry.json, spec.pick, maxItems)
      : summarizeJsonShape(entry.json);
    bodyStr = JSON.stringify(out, null, 2);
  } else {
    bodyStr = entry.bodyText ?? "(empty body)";
  }
  if (bodyStr.length > maxChars) {
    bodyStr = `${bodyStr.slice(0, maxChars - 30)}\n... (truncated at ${maxChars} chars)`;
  }
  return `NET [#${entry.index} ${entry.status} ${entry.method} ${entry.url} (${entry.durationMs}ms)]:\n${bodyStr}`;
}

function formatTargetSpec(target: TargetSpec): string {
  if (typeof target === "string") return target;
  if (target.css) return `css(${target.css})`;
  const parts: string[] = [];
  if (target.role) parts.push(target.role);
  if (target.name) parts.push(`"${target.name}"`);
  if (target.placeholder) parts.push(`placeholder="${target.placeholder}"`);
  if (target.label) parts.push(`label="${target.label}"`);
  if (target.text) parts.push(`text="${target.text}"`);
  if (target.index !== undefined) parts.push(`#${target.index}`);
  return parts.length > 0 ? parts.join(" ") : JSON.stringify(target);
}

function describeActStep(step: ActStep): string {
  switch (step.op) {
    case "goto":
      return `goto ${step.url}`;
    case "click":
    case "dblclick":
    case "hover":
    case "type":
    case "type_secret":
    case "select":
    case "upload":
      return `${step.op} ${formatTargetSpec(step.target)}`;
    case "click_xy":
    case "dblclick_xy":
      return `${step.op}(${step.x},${step.y})`;
    case "drag":
      return `drag ${Array.isArray(step.from) ? `(${step.from[0]},${step.from[1]})` : formatTargetSpec(step.from)} -> ${Array.isArray(step.to) ? `(${step.to[0]},${step.to[1]})` : formatTargetSpec(step.to)}`;
    case "press":
      return `press ${step.key}`;
    case "scroll":
      return `scroll ${step.direction ?? "down"}`;
    case "wait":
      return `wait${step.text ? ` text="${step.text}"` : step.selector ? ` selector="${step.selector}"` : step.url_contains ? ` url="${step.url_contains}"` : step.ms !== undefined ? ` ${step.ms}ms` : ""}`;
    case "wait_net":
    case "capture_net":
      return `${step.op} /${step.url_pattern}/`;
    case "wait_download":
      return `wait_download${step.filename_pattern ? ` /${step.filename_pattern}/` : ""}`;
    case "extract":
      return `extract ${step.selector ?? step.mode ?? "text"}`;
    case "eval":
      return "eval";
    default:
      return step.op;
  }
}

export async function executeAct(
  lifecycle: BrowserLifecycle,
  input: BrowserActInput,
  mcpSessionId?: string
): Promise<ToolResult> {
  if (!Array.isArray(input.steps) || input.steps.length === 0) {
    return { text: "Error: browser_act requires a non-empty steps array.", isError: true };
  }

  const tab = await lifecycle.resolveTab({
    tabId: input.tab_id,
    mcpSessionId,
    mode: input.mode,
  });

  return tab.enqueue(async () => {
    const t0 = performance.now();
    const batchStartMs = Date.now();
    const redactor = new SecretRedactor();
    const redactAll = (s: string) => tab.secretRedactor.redact(redactor.redact(s));
    const prevSnapshot = tab.lastSnapshot;
    const stepSummaries: string[] = [];
    const inlineOutputs: string[] = [];
    let capturedImage: { dataBase64: string; mimeType: string } | undefined;
    const settleMs = input.settle_ms ?? 1500;
    const maxChars = input.max_chars ?? 6000;

    if (input.on_dialog) {
      tab.nextDialogPolicy = {
        action: input.on_dialog.action,
        promptText: input.on_dialog.prompt_text,
      };
    }

    let currentStepDesc = "";

    try {
      for (let i = 0; i < input.steps.length; i++) {
        const step = input.steps[i]!;
        currentStepDesc = describeActStep(step);
        const st0 = performance.now();

        switch (step.op) {
          case "goto": {
            const safeUrl = assertSafeNavigationUrl(step.url);
            const waitUntil = step.wait_until ?? "load";
            const loadPromise = waitForPageLoad(tab, waitUntil, 18_000);
            const nav = await tab.session.send<{ errorText?: string }>("Page.navigate", {
              url: safeUrl,
            });
            if (nav.errorText) {
              throw new Error(`Navigation failed (${nav.errorText}): ${safeUrl}`);
            }
            tab.url = safeUrl;
            await loadPromise;
            if (waitUntil !== "domcontentloaded") {
              await waitForSmartSettle(tab, { maxSettleMs: Math.min(settleMs, 1200) });
            }
            stepSummaries.push(`goto ${safeUrl} (${Math.round(performance.now() - st0)}ms)`);
            break;
          }

          case "back":
          case "forward": {
            const hist = await tab.session.send<{
              currentIndex: number;
              entries: Array<{ id: number; url: string }>;
            }>("Page.getNavigationHistory");
            const nextIdx = step.op === "back" ? hist.currentIndex - 1 : hist.currentIndex + 1;
            const targetEntry = hist.entries[nextIdx];
            if (!targetEntry) throw new Error(`Cannot navigate ${step.op}: no history entry`);
            const loadP = waitForPageLoad(tab, "load", 12_000);
            await tab.session.send("Page.navigateToHistoryEntry", { entryId: targetEntry.id });
            await loadP;
            await waitForSmartSettle(tab, { maxSettleMs: settleMs });
            stepSummaries.push(`${step.op} -> ${targetEntry.url} (${Math.round(performance.now() - st0)}ms)`);
            break;
          }

          case "reload": {
            const loadP = waitForPageLoad(tab, "load", 15_000);
            await tab.session.send("Page.reload", { ignoreCache: Boolean(step.ignore_cache) });
            await loadP;
            await waitForSmartSettle(tab, { maxSettleMs: settleMs });
            stepSummaries.push(`reload (${Math.round(performance.now() - st0)}ms)`);
            break;
          }

          case "dblclick":
          case "click": {
            const act = await ensureActionable(tab, step.target);
            await dispatchClick(act.resolved.session, act.x, act.y, {
              button: step.button,
              double: step.op === "dblclick" || step.double,
            });
            await waitForSmartSettle(tab, { maxSettleMs: settleMs });
            stepSummaries.push(`${step.op} ${act.resolved.label} (${Math.round(performance.now() - st0)}ms)`);
            break;
          }

          case "dblclick_xy":
          case "click_xy": {
            await dispatchClick(tab.session, step.x, step.y, {
              button: step.button,
              double: step.op === "dblclick_xy" || step.double,
            });
            await waitForSmartSettle(tab, { maxSettleMs: settleMs });
            stepSummaries.push(`${step.op}(${step.x},${step.y}) (${Math.round(performance.now() - st0)}ms)`);
            break;
          }

          case "hover": {
            const act = await ensureActionable(tab, step.target);
            await dispatchHover(act.resolved.session, act.x, act.y);
            await sleep(80);
            stepSummaries.push(`hover ${act.resolved.label} (${Math.round(performance.now() - st0)}ms)`);
            break;
          }

          case "drag": {
            const fromPt = Array.isArray(step.from)
              ? { x: step.from[0], y: step.from[1], session: tab.session }
              : await ensureActionable(tab, step.from).then((a) => ({
                  x: a.x,
                  y: a.y,
                  session: a.resolved.session,
                }));
            const toPt = Array.isArray(step.to)
              ? { x: step.to[0], y: step.to[1] }
              : await ensureActionable(tab, step.to, { checkOcclusion: false }).then((a) => ({
                  x: a.x,
                  y: a.y,
                }));
            await dispatchDrag(fromPt.session, fromPt, toPt, step.steps ?? 10);
            await waitForSmartSettle(tab, { maxSettleMs: settleMs });
            stepSummaries.push(
              `drag (${fromPt.x},${fromPt.y})->(${toPt.x},${toPt.y}) (${Math.round(performance.now() - st0)}ms)`
            );
            break;
          }

          case "type": {
            const act = await ensureActionable(tab, step.target, { requireEditable: true });
            if (step.clear !== false || !act.focusedContentEditable) {
              await dispatchClick(act.resolved.session, act.x, act.y);
              await focusResolvedElement(
                tab,
                act.resolved.cssPath,
                act.resolved.backendNodeId,
                act.resolved.session,
                act.resolved.isolated
              );
            }
            if (step.clear !== false) {
              await clearFocusedInput(act.resolved.session);
            }
            await dispatchTypeText(act.resolved.session, step.text, {
              keystrokes: step.keystrokes,
            });
            if (step.submit) {
              await dispatchKeyPress(act.resolved.session, "Enter");
            }
            await waitForSmartSettle(tab, { maxSettleMs: settleMs });
            stepSummaries.push(`type ${act.resolved.label} (${Math.round(performance.now() - st0)}ms)`);
            break;
          }

          case "type_secret": {
            // Strictly validated sandboxed secret file read — NEVER logged or echoed!
            const secretVal = readSandboxedSecretFile(
              step.secret_file,
              lifecycle.config.secretDirs
            );
            redactor.add(secretVal);
            tab.secretRedactor.add(secretVal);
            const secretLen = secretVal.length;

            const act = await ensureActionable(tab, step.target, { requireEditable: true });
            await dispatchClick(act.resolved.session, act.x, act.y);
            await focusResolvedElement(
              tab,
              act.resolved.cssPath,
              act.resolved.backendNodeId,
              act.resolved.session,
              act.resolved.isolated
            );
            if (step.clear !== false) {
              await clearFocusedInput(act.resolved.session);
            }
            // Default to per-character trusted keystrokes for strict banking/auth React inputs
            await dispatchTypeText(act.resolved.session, secretVal, {
              keystrokes: step.keystrokes ?? true,
            });
            if (step.submit) {
              await dispatchKeyPress(act.resolved.session, "Enter");
            }
            await waitForSmartSettle(tab, { maxSettleMs: settleMs });
            stepSummaries.push(
              `type_secret(len=${secretLen}) ${act.resolved.label} (${Math.round(performance.now() - st0)}ms)`
            );
            break;
          }

          case "press": {
            await dispatchKeyPress(tab.session, step.key);
            await waitForSmartSettle(tab, { maxSettleMs: settleMs });
            stepSummaries.push(`press ${step.key} (${Math.round(performance.now() - st0)}ms)`);
            break;
          }

          case "select": {
            const act = await ensureActionable(tab, step.target, { checkOcclusion: false });
            if (!act.resolved.cssPath) {
              throw new Error(`select requires CSS-addressable <select> element: ${act.resolved.label}`);
            }
            const chosen = await act.resolved.isolated.evaluate<string>(
              `(() => {
                const sel = ${JSON.stringify(act.resolved.cssPath)};
                const wantVal = ${JSON.stringify(step.value ?? null)};
                const wantLabel = ${JSON.stringify(step.label ?? null)};
                const el = document.querySelector(sel);
                if (!el || el.tagName !== "SELECT") throw new Error("Target is not a <select> element");
                let match = null;
                for (const opt of Array.from(el.options)) {
                  if (wantVal !== null && opt.value === wantVal) { match = opt; break; }
                  if (wantLabel !== null && (opt.text || "").trim().toLowerCase().includes(wantLabel.toLowerCase())) { match = opt; break; }
                }
                if (!match) throw new Error("Option not found");
                el.value = match.value;
                el.dispatchEvent(new Event("input", { bubbles: true }));
                el.dispatchEvent(new Event("change", { bubbles: true }));
                return match.text || match.value;
              })()`
            );
            await waitForSmartSettle(tab, { maxSettleMs: settleMs });
            stepSummaries.push(`select "${chosen}" (${Math.round(performance.now() - st0)}ms)`);
            break;
          }

          case "scroll": {
            const dir = step.direction ?? "down";
            const pages = step.pages ?? 1;
            const px = Math.round(pages * 650);
            const deltaY = dir === "down" ? px : dir === "up" ? -px : 0;
            const deltaX = dir === "right" ? px : dir === "left" ? -px : 0;
            let sx = 400;
            let sy = 350;
            if (step.target) {
              const act = await ensureActionable(tab, step.target, { checkOcclusion: false });
              sx = act.x;
              sy = act.y;
            }
            await dispatchWheel(tab.session, sx, sy, deltaX, deltaY);
            await waitForSmartSettle(tab, { maxSettleMs: Math.min(settleMs, 800) });
            stepSummaries.push(`scroll ${dir} ${pages}p (${Math.round(performance.now() - st0)}ms)`);
            break;
          }

          case "upload": {
            const label = await uploadFiles(tab, step.target, step.files);
            await waitForSmartSettle(tab, { maxSettleMs: settleMs });
            stepSummaries.push(
              `upload ${step.files.length} file(s) -> ${label} (${Math.round(performance.now() - st0)}ms)`
            );
            break;
          }

          case "wait": {
            const timeout = step.timeout_ms ?? 10_000;
            if (step.ms !== undefined) {
              await sleep(Math.min(step.ms, 30_000));
            } else {
              const dl = Date.now() + timeout;
              let matched = false;
              while (Date.now() < dl) {
                matched = await tab.isolated
                  .evaluate<boolean>(
                    `(() => {
                      const txt = ${JSON.stringify(step.text ?? null)};
                      const urlSub = ${JSON.stringify(step.url_contains ?? null)};
                      const sel = ${JSON.stringify(step.selector ?? null)};
                      if (urlSub && !location.href.toLowerCase().includes(urlSub.toLowerCase())) return false;
                      if (sel && !document.querySelector(sel)) return false;
                      if (txt && !((document.body && document.body.innerText) || "").toLowerCase().includes(txt.toLowerCase())) return false;
                      return true;
                    })()`
                  )
                  .catch(() => false);
                if (matched) break;
                await sleep(100);
              }
              if (!matched) {
                throw new Error(`wait timed out after ${timeout}ms`);
              }
            }
            stepSummaries.push(`wait (${Math.round(performance.now() - st0)}ms)`);
            break;
          }

          case "wait_net": {
            const entry = await tab.network.waitForResponse({
              urlPattern: step.url_pattern,
              status: step.status,
              timeoutMs: step.timeout_ms ?? 8000,
              sinceMs: batchStartMs - 500,
            });
            stepSummaries.push(
              `wait_net #${entry.index} ${entry.status} (${Math.round(performance.now() - st0)}ms)`
            );
            break;
          }

          case "wait_download": {
            const dl = await lifecycle.downloads.waitForDownload({
              filenamePattern: step.filename_pattern,
              timeoutMs: step.timeout_ms ?? 30_000,
              sinceMs: batchStartMs - 1000,
            });
            stepSummaries.push(
              `wait_download ${dl.suggestedFilename} (${Math.round(performance.now() - st0)}ms)`
            );
            break;
          }

          case "capture_net": {
            inlineOutputs.push(formatCapturedNet(tab, step, batchStartMs - 60_000));
            stepSummaries.push(`capture_net /${step.url_pattern}/ (${Math.round(performance.now() - st0)}ms)`);
            break;
          }

          case "extract": {
            if (step.selector) {
              const val = await tab.isolated.evaluate<unknown>(
                `(() => {
                  const sel = ${JSON.stringify(step.selector)};
                  const attr = ${JSON.stringify(step.attr ?? null)};
                  const all = ${JSON.stringify(Boolean(step.all))};
                  const read = (el) => attr ? el.getAttribute(attr) : (el.innerText || el.textContent || "").replace(/\\s+/g, " ").trim();
                  if (all) return Array.from(document.querySelectorAll(sel)).slice(0, 100).map(read);
                  const el = document.querySelector(sel);
                  return el ? read(el) : null;
                })()`
              );
              inlineOutputs.push(`EXTRACT(${step.selector}): ${JSON.stringify(val)}`);
            } else {
              const txt = await extractStructuredContent(tab, step.mode ?? "text", {
                maxChars: Math.min(maxChars, 4000),
              });
              inlineOutputs.push(txt);
            }
            stepSummaries.push(`extract (${Math.round(performance.now() - st0)}ms)`);
            break;
          }

          case "eval": {
            // Runs inside isolated world (Page.createIsolatedWorld) — NEVER Runtime.enable!
            const val = await tab.isolated.evaluate<unknown>(step.js);
            inlineOutputs.push(
              `EVAL: ${typeof val === "string" ? val : JSON.stringify(val ?? null)}`
            );
            stepSummaries.push(`eval (${Math.round(performance.now() - st0)}ms)`);
            break;
          }

          case "screenshot": {
            const shot = await captureScreenshot(tab, {
              annotate: step.annotate,
              fullPage: step.full_page,
            });
            if (step.save_to) {
              const safeOut = validateOutputPath(step.save_to, [lifecycle.config.downloadDir]);
              writeFileSync(safeOut, Buffer.from(shot.dataBase64, "base64"));
              inlineOutputs.push(`SCREENSHOT saved: ${safeOut} (${(shot.bytes / 1024).toFixed(1)} KB)`);
            } else {
              capturedImage = { dataBase64: shot.dataBase64, mimeType: shot.mimeType };
              inlineOutputs.push(`SCREENSHOT captured (${(shot.bytes / 1024).toFixed(1)} KB, refs=${shot.annotatedRefs})`);
            }
            stepSummaries.push(`screenshot (${Math.round(performance.now() - st0)}ms)`);
            break;
          }
        }
      }

      // Build response according to return mode + check for CAPTCHA / bot wall
      const returnMode = input.return ?? "diff";
      const completedDls = lifecycle.downloads.completedSince(batchStartMs - 1000).map((d) => ({
        path: d.path,
        filename: d.suggestedFilename,
        sizeBytes: d.sizeBytes,
        sha256: d.sha256,
      }));
      const dialogs = tab.drainDialogs();
      const popups = tab.drainPopups().map((p) => ({ tabId: p.tabId, url: p.url }));

      const parts: string[] = [];
      parts.push(
        `OK [${input.steps.length}/${input.steps.length}] ${stepSummaries.join(" -> ")} (total ${Math.round(performance.now() - t0)}ms, tab=${tab.targetId})`
      );

      if (input.capture_net) {
        parts.push(formatCapturedNet(tab, input.capture_net, batchStartMs - 5000));
      }

      if (inlineOutputs.length > 0) {
        parts.push(inlineOutputs.join("\n"));
      }

      if (returnMode !== "none" && returnMode !== "net") {
        const { snapshot, bodySnippet } = await extractPageSnapshot(tab, { scope: "auto" });

        // Policy-safe CAPTCHA / anti-bot wall detection (never solves/bypasses!)
        const challenge = detectChallenge({
          url: snapshot.url,
          title: snapshot.title,
          frameUrls: tab.getAllFrameUrls(),
          bodySnippet,
        });

        if (challenge.detected) {
          lifecycle.setWaitingForHuman(true);
          const handoff =
            lifecycle.mode === "headless" ? await lifecycle.handoffGui(tab.targetId) : null;
          const payload = {
            status: "needs_human",
            challenge: challenge.challenge,
            reason: challenge.reason,
            url: challenge.url,
            mode: lifecycle.mode,
            handoff_ms: handoff?.handoffMs ?? 0,
            message:
              "Human verification required. Complete the challenge in the browser window, then resume.",
          };
          return {
            text: redactAll(`${parts.join("\n")}\n${JSON.stringify(payload, null, 2)}`),
            image: capturedImage,
          };
        }

        const remainingBudget = Math.max(
          800,
          maxChars - parts.reduce((a, p) => a + p.length + 1, 0)
        );
        if (returnMode === "digest") {
          parts.push(renderDigest(snapshot, remainingBudget));
        } else {
          parts.push(
            renderDiff(
              prevSnapshot,
              snapshot,
              { dialogs, popups, downloads: completedDls },
              remainingBudget
            )
          );
        }
      } else {
        if (dialogs.length > 0) parts.push(dialogs.map((d) => `DIALOG ${d}`).join("\n"));
        if (popups.length > 0) {
          parts.push(popups.map((p) => `POPUP OPENED: tab_id=${p.tabId} url=${p.url}`).join("\n"));
        }
        for (const dl of completedDls) {
          parts.push(
            `DOWNLOAD COMPLETED: ${dl.path ?? dl.filename} (${dl.sizeBytes ?? 0} B${dl.sha256 ? `, sha256:${dl.sha256}` : ""})`
          );
        }
      }

      return {
        text: redactAll(parts.join("\n")),
        image: capturedImage,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const totalSteps = input.steps.length;
      const completedCount = stepSummaries.length;
      const failedStepNum = completedCount + 1;
      const remainingCount = Math.max(0, totalSteps - failedStepNum);
      const dialogs = tab.drainDialogs();
      const popups = tab.drainPopups().map((p) => ({ tabId: p.tabId, url: p.url }));
      const completedDls = lifecycle.downloads.completedSince(batchStartMs - 1000).map((d) => ({
        path: d.path,
        filename: d.suggestedFilename,
        sizeBytes: d.sizeBytes,
        sha256: d.sha256,
      }));

      const errParts: string[] = [];
      if (completedCount > 0) {
        errParts.push(
          `PARTIAL [${completedCount}/${totalSteps} succeeded; failed at step ${failedStepNum}/${totalSteps}: ${currentStepDesc}]`
        );
        errParts.push(
          `Completed steps (do NOT re-run):\n${stepSummaries.map((s, idx) => `  ${idx + 1}. ${s}`).join("\n")}`
        );
      } else if (totalSteps > 1) {
        errParts.push(
          `FAILED [0/${totalSteps} succeeded; failed at step 1/${totalSteps}: ${currentStepDesc}]`
        );
      }

      if (inlineOutputs.length > 0) {
        errParts.push(inlineOutputs.join("\n"));
      }
      if (dialogs.length > 0) {
        errParts.push(dialogs.map((d) => `DIALOG ${d}`).join("\n"));
      }
      if (popups.length > 0) {
        errParts.push(popups.map((p) => `POPUP OPENED: tab_id=${p.tabId} url=${p.url}`).join("\n"));
      }
      for (const dl of completedDls) {
        errParts.push(
          `DOWNLOAD COMPLETED: ${dl.path ?? dl.filename} (${dl.sizeBytes ?? 0} B${dl.sha256 ? `, sha256:${dl.sha256}` : ""})`
        );
      }

      errParts.push(
        totalSteps > 1
          ? `ERROR [step ${failedStepNum}/${totalSteps}]: ${msg}`
          : `ERROR: ${msg}`
      );
      if (remainingCount > 0) {
        const nextNum = failedStepNum + 1;
        const skippedRange = nextNum === totalSteps ? `${nextNum}` : `${nextNum}..${totalSteps}`;
        errParts.push(
          `Skipped steps: ${skippedRange} (${remainingCount} remaining). Resume from step ${failedStepNum}.`
        );
      }

      return {
        text: redactAll(errParts.join("\n")),
        image: capturedImage,
        isError: true,
      };
    } finally {
      redactor.clear();
    }
  });
}

export interface BrowserInspectInput {
  tab_id?: string;
  view?: "digest" | "find" | "text" | "markdown" | "table" | "links" | "webmcp" | "screenshot";
  scope?: "auto" | "main" | "full" | string;
  query?: string;
  annotate?: boolean;
  full_page?: boolean;
  max_chars?: number;
  save_to?: string;
}

export async function executeInspect(
  lifecycle: BrowserLifecycle,
  input: BrowserInspectInput,
  mcpSessionId?: string
): Promise<ToolResult> {
  const tab = await lifecycle.resolveTab({ tabId: input.tab_id, mcpSessionId });
  return tab.enqueue(async () => {
    const view = input.view ?? "digest";
    const maxChars = input.max_chars ?? 6000;

    if (view === "screenshot") {
      const shot = await captureScreenshot(tab, {
        annotate: input.annotate,
        fullPage: input.full_page,
      });
      if (input.save_to) {
        const safeOut = validateOutputPath(input.save_to, [lifecycle.config.downloadDir]);
        writeFileSync(safeOut, Buffer.from(shot.dataBase64, "base64"));
        return {
          text: `Screenshot saved to ${safeOut} (${(shot.bytes / 1024).toFixed(1)} KB, annotated_refs=${shot.annotatedRefs})`,
        };
      }
      return {
        text: `Screenshot (${(shot.bytes / 1024).toFixed(1)} KB, annotated_refs=${shot.annotatedRefs}) | ${tab.url}`,
        image: { dataBase64: shot.dataBase64, mimeType: shot.mimeType },
      };
    }

    if (view === "digest") {
      const { snapshot, bodySnippet } = await extractPageSnapshot(tab, {
        scope: input.scope ?? "auto",
      });
      const challenge = detectChallenge({
        url: snapshot.url,
        title: snapshot.title,
        frameUrls: tab.getAllFrameUrls(),
        bodySnippet,
      });
      const digest = renderDigest(snapshot, maxChars);
      const header = `[${snapshot.extractionMs}ms | ${snapshot.elements.length} refs | ${snapshot.frameCount} frame(s) | ${snapshot.source}]`;
      const out = tab.secretRedactor.redact(
        challenge.detected
          ? `${header}\nNEEDS_HUMAN (${challenge.challenge}): ${challenge.reason}\n${digest}`
          : `${header}\n${digest}`
      );
      if (input.save_to) {
        const safeOut = validateOutputPath(input.save_to, [lifecycle.config.downloadDir]);
        writeFileSync(safeOut, out, "utf8");
      }
      return { text: out };
    }

    const content = tab.secretRedactor.redact(
      await extractStructuredContent(tab, view, {
        scope: input.scope,
        query: input.query,
        maxChars,
      })
    );
    if (input.save_to) {
      const safeOut = validateOutputPath(input.save_to, [lifecycle.config.downloadDir]);
      writeFileSync(safeOut, content, "utf8");
    }
    return { text: content };
  });
}

export interface BrowserNetInput {
  tab_id?: string;
  action: "list" | "get" | "clear" | "block_assets";
  url_pattern?: string;
  index?: number;
  pick?: string;
  max_items?: number;
  max_chars?: number;
  save_to?: string;
  block_assets?: AssetBlockMode;
}

export async function executeNet(
  lifecycle: BrowserLifecycle,
  input: BrowserNetInput,
  mcpSessionId?: string
): Promise<ToolResult> {
  const tab = await lifecycle.resolveTab({ tabId: input.tab_id, mcpSessionId });
  return tab.enqueue(async () => {
    const maxChars = input.max_chars ?? 6000;

    if (input.action === "clear") {
      tab.network.clear();
      return { text: "Cleared captured XHR/fetch buffer for current tab." };
    }

    if (input.action === "block_assets") {
      const mode = input.block_assets ?? "none";
      await tab.network.setBlockAssets(mode);
      return { text: `Asset blocking set to "${mode}" via C++ Network.setBlockedURLs.` };
    }

    if (input.action === "list") {
      const entries = tab.network.list(input.url_pattern);
      if (entries.length === 0) {
        return {
          text: `No captured JSON XHR/fetch requests${input.url_pattern ? ` matching /${input.url_pattern}/` : ""} (block_assets=${tab.network.currentBlockMode}).`,
        };
      }
      const lines = entries.map(
        (e) =>
          `#${e.index} ${e.status} ${e.method} ${(e.bodySize / 1024).toFixed(1)}KB ${e.durationMs}ms ${e.url}`
      );
      return { text: lines.join("\n").slice(0, maxChars) };
    }

    // action === "get"
    const entry =
      input.index !== undefined
        ? tab.network.getByIndex(input.index)
        : input.url_pattern
          ? tab.network.latestMatching(input.url_pattern)
          : tab.network.list().at(-1);

    if (!entry) {
      return { text: "No matching captured XHR/fetch entry found.", isError: true };
    }

    let formatted: string;
    if (entry.json !== undefined) {
      const projected = input.pick
        ? projectJson(entry.json, input.pick, input.max_items ?? 25)
        : entry.bodySize > maxChars
          ? summarizeJsonShape(entry.json)
          : entry.json;
      formatted = JSON.stringify(projected, null, 2);
    } else {
      formatted = entry.bodyText ?? "(empty body)";
    }

    if (input.save_to) {
      const safeOut = validateOutputPath(input.save_to, [lifecycle.config.downloadDir]);
      writeFileSync(safeOut, tab.secretRedactor.redact(entry.bodyText ?? formatted), "utf8");
      return {
        text: `Saved #${entry.index} (${entry.bodySize} B) to ${safeOut}`,
      };
    }

    const header = `#${entry.index} ${entry.status} ${entry.method} ${entry.url} (${entry.durationMs}ms, ${(entry.bodySize / 1024).toFixed(1)}KB)`;
    const body =
      formatted.length > maxChars
        ? `${formatted.slice(0, maxChars - 30)}\n... (truncated at ${maxChars} chars)`
        : formatted;
    return { text: tab.secretRedactor.redact(`${header}\n${body}`) };
  });
}

export interface BrowserTabsInput {
  action: "list" | "open" | "focus" | "close" | "fanout";
  tab_id?: string;
  url?: string;
  // fanout options
  urls?: string[];
  extract?: "digest" | "text" | "markdown" | "table" | "links";
  capture_net?: CaptureNetSpec;
  block_assets?: AssetBlockMode;
  concurrency?: number;
  max_chars_per_url?: number;
}

export async function executeTabs(
  lifecycle: BrowserLifecycle,
  input: BrowserTabsInput,
  _mcpSessionId?: string
): Promise<ToolResult> {
  if (input.action === "list") {
    if (!lifecycle.isRunning) return { text: "Browser is asleep (0 open tabs)." };
    const tabs = await lifecycle.listPageTargets();
    if (tabs.length === 0) return { text: "No open tabs." };
    return {
      text: tabs
        .map(
          (t, i) =>
            `${t.active ? "*" : " "} [${i + 1}] ${t.targetId} | ${t.title || "(untitled)"} | ${t.url}`
        )
        .join("\n"),
    };
  }

  if (input.action === "open") {
    const safeUrl = input.url ? assertSafeNavigationUrl(input.url) : "about:blank";
    const tab = await lifecycle.createTab(safeUrl);
    if (safeUrl !== "about:blank") {
      await waitForPageLoad(tab, "load", 15_000).catch(() => {});
    }
    return { text: `Opened tab ${tab.targetId} -> ${tab.url}` };
  }

  if (input.action === "focus") {
    if (!input.tab_id) return { text: "Error: tab_id is required for focus.", isError: true };
    const tab = await lifecycle.focusTab(input.tab_id);
    return { text: `Focused tab ${tab.targetId} | ${tab.url}` };
  }

  if (input.action === "close") {
    if (!input.tab_id) return { text: "Error: tab_id is required for close.", isError: true };
    const closed = await lifecycle.closeTab(input.tab_id);
    return { text: closed ? `Closed tab ${input.tab_id}` : `Tab ${input.tab_id} not found` };
  }

  // Parallel bounded multi-URL fanout!
  if (input.action === "fanout") {
    const rawUrls = input.urls ?? [];
    if (rawUrls.length === 0) {
      return { text: "Error: fanout requires a non-empty urls array.", isError: true };
    }
    const urls = rawUrls.map((u) => assertSafeNavigationUrl(u));
    await lifecycle.ensureBrowser();
    const t0 = performance.now();
    const concurrency = Math.max(1, Math.min(input.concurrency ?? 3, 5, urls.length));
    const maxPerUrl = input.max_chars_per_url ?? 1500;
    const extractMode = input.extract ?? "text";

    const results: Array<{ url: string; ok: boolean; ms: number; content: string }> = new Array(
      urls.length
    );
    let cursor = 0;

    async function worker(): Promise<void> {
      const tab = await lifecycle.createTab("about:blank", { enforceCap: false });
      try {
        if (input.block_assets && input.block_assets !== "none") {
          await tab.network.setBlockAssets(input.block_assets);
        }
        while (cursor < urls.length) {
          const idx = cursor++;
          const targetUrl = urls[idx]!;
          const ut0 = performance.now();
          try {
            tab.network.clear();
            const navStart = Date.now();
            const loadP = waitForPageLoad(tab, "load", 15_000);
            await tab.session.send("Page.navigate", { url: targetUrl });
            tab.url = targetUrl;
            await loadP;
            await waitForSmartSettle(tab, { maxSettleMs: 1000 });

            let content: string;
            if (input.capture_net) {
              content = formatCapturedNet(tab, input.capture_net, navStart - 500);
            } else if (extractMode === "digest") {
              const { snapshot } = await extractPageSnapshot(tab, { scope: "auto" });
              content = renderDigest(snapshot, maxPerUrl);
            } else {
              content = await extractStructuredContent(tab, extractMode, { maxChars: maxPerUrl });
            }
            results[idx] = {
              url: targetUrl,
              ok: true,
              ms: Math.round(performance.now() - ut0),
              content,
            };
          } catch (err) {
            results[idx] = {
              url: targetUrl,
              ok: false,
              ms: Math.round(performance.now() - ut0),
              content: `ERROR: ${err instanceof Error ? err.message : String(err)}`,
            };
          }
        }
      } finally {
        await lifecycle.closeTab(tab.targetId).catch(() => {});
      }
    }

    await Promise.all(Array.from({ length: concurrency }, () => worker()));

    const outLines = [
      `FANOUT [${urls.length} URLs, concurrency=${concurrency}, total=${Math.round(performance.now() - t0)}ms]:`,
    ];
    for (let i = 0; i < results.length; i++) {
      const r = results[i]!;
      outLines.push(`\n--- [${i + 1}] ${r.url} (${r.ok ? "OK" : "ERR"} ${r.ms}ms) ---\n${r.content}`);
    }
    return { text: outLines.join("\n") };
  }

  return { text: `Unknown tabs action: ${String(input.action)}`, isError: true };
}

export interface BrowserSessionInput {
  action:
    | "status"
    | "wake"
    | "sleep"
    | "handoff_gui"
    | "handoff_remote"
    | "cookies"
    | "diagnostics";
  mode?: BrowserMode;
  idle_timeout_sec?: number;
  domain?: string;
  tab_id?: string;
  reason?: string;
  timeout_sec?: number;
  wait_sec?: number;
}

export async function executeSession(
  lifecycle: BrowserLifecycle,
  input: BrowserSessionInput,
  mcpSessionId?: string
): Promise<ToolResult> {
  if (input.idle_timeout_sec !== undefined) {
    lifecycle.setIdleTimeout(input.idle_timeout_sec);
  }

  switch (input.action) {
    case "wake": {
      const t0 = performance.now();
      await lifecycle.ensureBrowser(input.mode);
      const status = await lifecycle.getStatus();
      return {
        text: JSON.stringify(
          {
            woke: true,
            elapsed_ms: Math.round(performance.now() - t0),
            mode: status.mode,
            transport: status.transport,
            browser: status.browser,
            externalOwner: status.externalOwner,
          },
          null,
          2
        ),
      };
    }

    case "sleep": {
      const res = await lifecycle.sleep();
      return {
        text: JSON.stringify(
          {
            slept: res.closed,
            externalOwner: res.externalOwner,
            elapsed_ms: res.elapsedMs,
            note: res.externalOwner
              ? "Disconnected from externally owned browser without closing it."
              : "Browser closed cleanly via CDP Browser.close.",
          },
          null,
          2
        ),
      };
    }

    case "handoff_gui": {
      const res = await lifecycle.handoffGui(input.tab_id);
      return {
        text: JSON.stringify(
          {
            status: "needs_human",
            mode: res.mode,
            handoff_ms: res.handoffMs,
            url: res.url,
            rdp_ready: res.rdpReady,
          },
          null,
          2
        ),
      };
    }

    case "handoff_remote": {
      const rawWait = input.wait_sec === undefined ? 90 : input.wait_sec;
      const waitSec =
        typeof rawWait === "number" && Number.isFinite(rawWait)
          ? Math.max(0, Math.min(180, rawWait))
          : 90;

      const summary = await lifecycle.handoff.start({
        tabId: input.tab_id,
        mcpSessionId,
        mode: input.mode,
        reason: input.reason,
        timeoutSec: input.timeout_sec,
      });

      const waited = await lifecycle.handoff.waitForCompletion(summary.id, waitSec * 1000);

      if (!waited.completed) {
        return {
          text: JSON.stringify(
            {
              status: "waiting",
              handoff_id: waited.summary.id,
              tab_id: waited.summary.tab_id,
              url: waited.summary.url,
              expires_at: waited.summary.expires_at,
              note: "User has not completed handoff yet; session remains active and will wake/notify on completion.",
            },
            null,
            2
          ),
        };
      }

      // Completed (done / cancelled / expired) within wait_sec: refresh page digest/URL/title
      let digestText = "";
      let finalUrl = waited.summary.url;
      let finalTitle = waited.summary.title;
      const tab = lifecycle.getTab(waited.summary.tab_id);
      if (tab && !tab.isDisposed && lifecycle.isRunning) {
        try {
          const { snapshot } = await tab.enqueue(() =>
            extractPageSnapshot(tab, { scope: "auto" })
          );
          finalUrl = snapshot.url || finalUrl;
          finalTitle = snapshot.title || finalTitle;
          digestText = renderDigest(snapshot, 4000);
        } catch {
          // Best-effort digest refresh
        }
      }

      const payload: Record<string, unknown> = {
        status: waited.summary.status,
        handoff_id: waited.summary.id,
        tab_id: waited.summary.tab_id,
        url: finalUrl,
        title: finalTitle,
        domain: extractDomain(finalUrl) || waited.summary.domain,
      };
      if (waited.note) payload.note = waited.note;

      const text = digestText
        ? `${JSON.stringify(payload, null, 2)}\n\n${digestText}`
        : JSON.stringify(payload, null, 2);
      return { text: tab ? tab.secretRedactor.redact(text) : text };
    }

    case "cookies": {
      const summary = await lifecycle.getCookiesSummary(input.domain);
      return {
        text: JSON.stringify(
          {
            redacted: true,
            total: summary.total,
            domains: summary.domains,
          },
          null,
          2
        ),
      };
    }

    case "status":
    case "diagnostics": {
      const status = await lifecycle.getStatus();
      return { text: JSON.stringify(status, null, 2) };
    }
  }
}
