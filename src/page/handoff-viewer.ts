import type { HandoffSessionSummary } from "./handoff.ts";

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeJsonForScript(obj: unknown): string {
  return JSON.stringify(obj).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026");
}

/**
 * Renders a self-contained dark-mode HTML5 mobile & desktop remote browser viewer.
 * Zero external dependencies; authenticates API calls via Bearer token from `?token=`
 * (immediately scrubbed from address bar) or same-origin reverse-proxy auth.
 */
export function renderHandoffViewerHtml(summary: HandoffSessionSummary): string {
  const titleText = escapeHtml(summary.domain || summary.url || "Remote Browser Handoff");
  const initialJson = safeJsonForScript(summary);

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover" />
<meta name="referrer" content="no-referrer" />
<title>rawcdp Handoff — ${titleText}</title>
<style>
  :root {
    color-scheme: dark;
    --bg: #0b0e14;
    --surface: #131823;
    --surface-2: #1b2232;
    --border: #263044;
    --text: #e6edf7;
    --muted: #8b9bb4;
    --accent: #3b82f6;
    --green: #16a34a;
    --green-hover: #15803d;
    --red: #dc2626;
    --amber: #d97706;
  }
  * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
  html, body {
    margin: 0; padding: 0; height: 100%; width: 100%;
    background: var(--bg); color: var(--text);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
    overflow: hidden;
  }
  .app {
    display: flex; flex-direction: column; height: 100dvh; width: 100vw;
  }
  .topbar {
    display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
    padding: 8px 10px; background: var(--surface); border-bottom: 1px solid var(--border);
    flex-shrink: 0;
  }
  .nav-group, .action-group { display: flex; align-items: center; gap: 6px; }
  .url-box {
    flex: 1 1 180px; min-width: 120px;
    background: var(--bg); border: 1px solid var(--border); border-radius: 8px;
    padding: 6px 10px; font-size: 12px; color: var(--muted);
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
  .reason-bar {
    display: flex; align-items: center; justify-content: space-between; gap: 8px;
    padding: 6px 12px; background: var(--surface-2); border-bottom: 1px solid var(--border);
    font-size: 13px; flex-shrink: 0;
  }
  .reason-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .meta-right { display: flex; align-items: center; gap: 8px; flex-shrink: 0; font-size: 12px; color: var(--muted); }
  .pill {
    display: inline-flex; align-items: center; gap: 5px;
    padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 600; text-transform: uppercase;
    background: #1e293b; color: var(--text);
  }
  .pill.active { background: rgba(22, 163, 74, 0.2); color: #4ade80; }
  .pill.done { background: rgba(59, 130, 246, 0.2); color: #93c5fd; }
  .pill.cancelled, .pill.expired { background: rgba(220, 38, 38, 0.2); color: #fca5a5; }
  button {
    appearance: none; border: 1px solid var(--border); background: var(--surface-2);
    color: var(--text); border-radius: 8px; padding: 6px 10px; font-size: 13px; font-weight: 500;
    cursor: pointer; touch-action: manipulation; line-height: 1.2;
  }
  button:active { opacity: 0.8; }
  button:disabled { opacity: 0.45; cursor: not-allowed; }
  button.primary { background: var(--green); border-color: var(--green); color: #fff; font-weight: 600; }
  button.primary:hover:not(:disabled) { background: var(--green-hover); }
  button.danger { background: rgba(220, 38, 38, 0.16); border-color: rgba(220, 38, 38, 0.45); color: #fca5a5; }
  button.zoom-btn { background: rgba(59, 130, 246, 0.18); border-color: rgba(59, 130, 246, 0.5); color: #93c5fd; }
  button.zoom-btn.on { background: var(--accent); border-color: var(--accent); color: #fff; }
  .stage-wrap {
    position: relative; flex: 1 1 auto; min-height: 0;
    display: flex; align-items: center; justify-content: center;
    background: #05070b; overflow: hidden; touch-action: none; outline: none;
  }
  .frame-box {
    position: relative; max-width: 100%; max-height: 100%;
    overflow: hidden; user-select: none; -webkit-user-select: none;
    cursor: crosshair; box-shadow: 0 12px 40px rgba(0,0,0,0.6);
  }
  #screen {
    display: block; max-width: 100vw; max-height: 100%; width: auto; height: auto;
    pointer-events: none; transform-origin: 0 0; will-change: transform;
  }
  .overlay-banner {
    position: absolute; inset: 0; display: none;
    align-items: center; justify-content: center; flex-direction: column; gap: 8px;
    background: rgba(5, 7, 11, 0.82); backdrop-filter: blur(4px); text-align: center; padding: 20px;
  }
  .overlay-banner.show { display: flex; }
  .overlay-banner h2 { margin: 0; font-size: 20px; }
  .overlay-banner p { margin: 0; font-size: 13px; color: var(--muted); max-width: 420px; }
  .click-dot {
    position: fixed; width: 18px; height: 18px; border-radius: 50%;
    border: 2px solid #60a5fa; background: rgba(59,130,246,0.28);
    transform: translate(-50%, -50%) scale(0.6); pointer-events: none;
    animation: tap 320ms ease-out forwards; z-index: 50;
  }
  @keyframes tap {
    to { transform: translate(-50%, -50%) scale(1.6); opacity: 0; }
  }
  .controls {
    display: flex; flex-direction: column; gap: 6px;
    padding: 8px 10px calc(8px + env(safe-area-inset-bottom));
    background: var(--surface); border-top: 1px solid var(--border); flex-shrink: 0;
  }
  .input-row { display: flex; gap: 6px; align-items: center; }
  .input-row input {
    flex: 1 1 auto; min-width: 0; padding: 8px 10px;
    background: var(--bg); color: var(--text); border: 1px solid var(--border);
    border-radius: 8px; font-size: 15px; outline: none;
  }
  .input-row input:focus { border-color: var(--accent); }
  .keys-row {
    display: flex; gap: 6px; overflow-x: auto; padding-bottom: 2px;
    scrollbar-width: none;
  }
  .keys-row::-webkit-scrollbar { display: none; }
  .keys-row button { flex-shrink: 0; font-size: 12px; padding: 5px 9px; }
  .hidden { display: none !important; }
</style>
</head>
<body>
<div class="app">
  <div class="topbar">
    <div class="nav-group">
      <button id="btn-back" title="Back" aria-label="Back">&#8592;</button>
      <button id="btn-fwd" title="Forward" aria-label="Forward">&#8594;</button>
      <button id="btn-reload" title="Reload" aria-label="Reload">&#8635;</button>
    </div>
    <div id="url-display" class="url-box" title=""></div>
    <div class="action-group">
      <button id="btn-zoom" class="zoom-btn hidden">Zoom CAPTCHA</button>
      <button id="btn-done" class="primary">Done</button>
      <button id="btn-cancel" class="danger">Cancel</button>
    </div>
  </div>
  <div class="reason-bar">
    <div id="reason-text" class="reason-text"></div>
    <div class="meta-right">
      <span id="conn-state">connecting...</span>
      <span id="ttl-text"></span>
      <span id="status-pill" class="pill active">active</span>
    </div>
  </div>
  <div id="stage" class="stage-wrap" tabindex="0">
    <div id="frame-box" class="frame-box">
      <img id="screen" alt="Live browser view" draggable="false" />
    </div>
    <div id="overlay" class="overlay-banner">
      <h2 id="overlay-title">Waiting for frame...</h2>
      <p id="overlay-msg">Connecting to live browser session.</p>
    </div>
  </div>
  <div class="controls">
    <div class="input-row">
      <input id="text-input" type="text" placeholder="Type text, OTP, or password..." autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" />
      <button id="btn-mask" title="Toggle secret mask" aria-label="Toggle mask">Hide</button>
      <button id="btn-send">Send</button>
    </div>
    <div class="keys-row">
      <button data-key="Enter">Enter</button>
      <button data-key="Backspace">Backspace</button>
      <button data-key="Tab">Tab</button>
      <button data-key="Escape">Esc</button>
      <button data-key="ArrowUp">&#8593;</button>
      <button data-key="ArrowDown">&#8595;</button>
      <button data-key="ArrowLeft">&#8592;</button>
      <button data-key="ArrowRight">&#8594;</button>
      <button data-key="Delete">Del</button>
      <button id="btn-scroll-up">Scroll &#8593;</button>
      <button id="btn-scroll-down">Scroll &#8595;</button>
    </div>
  </div>
</div>
<script>
(() => {
  const initialState = ${initialJson};
  const sessionId = initialState.id;

  const params = new URLSearchParams(window.location.search);
  const token = params.get("token") || "";
  if (params.has("token") && window.history && window.history.replaceState) {
    params.delete("token");
    const cleanQuery = params.toString();
    const cleanUrl = window.location.pathname + (cleanQuery ? "?" + cleanQuery : "") + window.location.hash;
    window.history.replaceState(null, "", cleanUrl);
  }

  const basePath = "/handoff/" + encodeURIComponent(sessionId);
  const authHeaders = () => {
    const h = {};
    if (token) h["Authorization"] = "Bearer " + token;
    return h;
  };

  let state = initialState;
  let deviceW = (state.viewport && state.viewport.width) || 1280;
  let deviceH = (state.viewport && state.viewport.height) || 800;
  let hasFrame = false;
  let zoomed = false;
  let zoomView = null; // { scale, tx, ty } in CSS pixels relative to unzoomed img rect
  let streamAbort = null;

  const elUrl = document.getElementById("url-display");
  const elReason = document.getElementById("reason-text");
  const elConn = document.getElementById("conn-state");
  const elTtl = document.getElementById("ttl-text");
  const elPill = document.getElementById("status-pill");
  const elStage = document.getElementById("stage");
  const elBox = document.getElementById("frame-box");
  const elImg = document.getElementById("screen");
  const elOverlay = document.getElementById("overlay");
  const elOverlayTitle = document.getElementById("overlay-title");
  const elOverlayMsg = document.getElementById("overlay-msg");
  const elZoom = document.getElementById("btn-zoom");
  const elDone = document.getElementById("btn-done");
  const elCancel = document.getElementById("btn-cancel");
  const elInput = document.getElementById("text-input");
  const elMask = document.getElementById("btn-mask");
  const elSend = document.getElementById("btn-send");

  function updateTtl() {
    if (!state || state.status !== "active") {
      elTtl.textContent = "";
      return;
    }
    const rem = Math.max(0, Math.ceil((state.expires_at - Date.now()) / 1000));
    const m = Math.floor(rem / 60);
    const s = rem % 60;
    elTtl.textContent = m + ":" + String(s).padStart(2, "0");
  }
  setInterval(updateTtl, 1000);

  function applyZoomTransform() {
    if (!zoomed || !state.captcha_rect || !hasFrame) {
      elImg.style.transform = "";
      zoomView = null;
      elZoom.classList.remove("on");
      return;
    }
    const rect = elBox.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const c = state.captcha_rect;
    const padX = Math.max(24, c.width * 0.15);
    const padY = Math.max(24, c.height * 0.15);
    const targetW = Math.min(deviceW, c.width + padX * 2);
    const targetH = Math.min(deviceH, c.height + padY * 2);
    const scale = Math.max(1, Math.min(4, Math.min(deviceW / targetW, deviceH / targetH)));
    const cx = (c.x + c.width / 2) / deviceW;
    const cy = (c.y + c.height / 2) / deviceH;
    const tx = Math.min(0, Math.max(rect.width * (1 - scale), rect.width * (0.5 - cx * scale)));
    const ty = Math.min(0, Math.max(rect.height * (1 - scale), rect.height * (0.5 - cy * scale)));
    zoomView = { scale, tx, ty };
    elImg.style.transform = "translate(" + tx.toFixed(1) + "px," + ty.toFixed(1) + "px) scale(" + scale.toFixed(3) + ")";
    elZoom.classList.add("on");
  }

  function renderState(next) {
    state = next;
    if (state.viewport && state.viewport.width > 0 && state.viewport.height > 0) {
      deviceW = state.viewport.width;
      deviceH = state.viewport.height;
    }
    elUrl.textContent = state.url || state.domain || "about:blank";
    elUrl.title = state.url || "";
    elReason.textContent = state.reason || "Remote handoff";
    elPill.textContent = state.status;
    elPill.className = "pill " + state.status;
    updateTtl();

    const active = state.status === "active";
    elDone.disabled = !active;
    elCancel.disabled = !active;

    if (state.captcha_rect) {
      elZoom.classList.remove("hidden");
      if (zoomed) applyZoomTransform();
    } else {
      elZoom.classList.add("hidden");
      if (zoomed) {
        zoomed = false;
        applyZoomTransform();
      }
    }

    if (!active) {
      elOverlayTitle.textContent =
        state.status === "done" ? "Handoff Complete" :
        state.status === "cancelled" ? "Handoff Cancelled" : "Handoff Expired";
      elOverlayMsg.textContent = "Control has been returned to the agent. You may close this view.";
      elOverlay.classList.add("show");
      elConn.textContent = "closed";
    } else if (!hasFrame) {
      elOverlayTitle.textContent = "Connecting...";
      elOverlayMsg.textContent = "Waiting for live browser frame.";
      elOverlay.classList.add("show");
    }
  }

  function mapClientPoint(clientX, clientY) {
    const rect = elBox.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    let rx = clientX - rect.left;
    let ry = clientY - rect.top;
    if (zoomView) {
      rx = (rx - zoomView.tx) / zoomView.scale;
      ry = (ry - zoomView.ty) / zoomView.scale;
    }
    const nx = Math.max(0, Math.min(1, rx / rect.width));
    const ny = Math.max(0, Math.min(1, ry / rect.height));
    return {
      x: Math.round(nx * deviceW),
      y: Math.round(ny * deviceH),
    };
  }

  function showTapFeedback(clientX, clientY) {
    const dot = document.createElement("div");
    dot.className = "click-dot";
    dot.style.left = clientX + "px";
    dot.style.top = clientY + "px";
    document.body.appendChild(dot);
    setTimeout(() => dot.remove(), 350);
  }

  async function sendInput(payload) {
    if (!state || state.status !== "active") return;
    try {
      await fetch(basePath + "/input", {
        method: "POST",
        headers: Object.assign({ "Content-Type": "application/json" }, authHeaders()),
        body: JSON.stringify(payload),
      });
    } catch {}
  }

  async function completeHandoff(status) {
    if (!state || state.status !== "active") return;
    elDone.disabled = true;
    elCancel.disabled = true;
    try {
      const resp = await fetch(basePath + "/complete", {
        method: "POST",
        headers: Object.assign({ "Content-Type": "application/json" }, authHeaders()),
        body: JSON.stringify({ status }),
      });
      if (resp.ok) {
        renderState(await resp.json());
      }
    } catch {}
  }

  // Pointer interaction: supports single clicks, double clicks, and drags (slider CAPTCHAs)
  let dragState = null;
  let lastMoveSent = 0;

  elStage.addEventListener("pointerdown", (e) => {
    if (!state || state.status !== "active" || !hasFrame) return;
    if (e.button > 2) return;
    const pt = mapClientPoint(e.clientX, e.clientY);
    if (!pt) return;
    e.preventDefault();
    elStage.focus({ preventScroll: true });
    try { elStage.setPointerCapture(e.pointerId); } catch {}
    const button = e.button === 2 ? "right" : e.button === 1 ? "middle" : "left";
    dragState = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startPt: pt,
      button,
      dragging: false,
    };
  });

  elStage.addEventListener("pointermove", (e) => {
    if (!dragState || e.pointerId !== dragState.pointerId) return;
    const pt = mapClientPoint(e.clientX, e.clientY);
    if (!pt) return;
    const dx = e.clientX - dragState.startClientX;
    const dy = e.clientY - dragState.startClientY;
    if (!dragState.dragging && (dx * dx + dy * dy) >= 36) {
      dragState.dragging = true;
      void sendInput({
        events: [
          { type: "mousemove", x: dragState.startPt.x, y: dragState.startPt.y },
          { type: "mousedown", x: dragState.startPt.x, y: dragState.startPt.y, button: dragState.button },
          { type: "mousemove", x: pt.x, y: pt.y, button: dragState.button },
        ],
      });
      lastMoveSent = performance.now();
      return;
    }
    if (dragState.dragging) {
      const now = performance.now();
      if (now - lastMoveSent >= 32) {
        lastMoveSent = now;
        void sendInput({ event: { type: "mousemove", x: pt.x, y: pt.y, button: dragState.button } });
      }
    }
  });

  function finishPointer(e) {
    if (!dragState || e.pointerId !== dragState.pointerId) return;
    const cur = dragState;
    dragState = null;
    const pt = mapClientPoint(e.clientX, e.clientY) || cur.startPt;
    if (cur.dragging) {
      void sendInput({ event: { type: "mouseup", x: pt.x, y: pt.y, button: cur.button } });
    } else {
      showTapFeedback(e.clientX, e.clientY);
      void sendInput({ event: { type: "click", x: pt.x, y: pt.y, button: cur.button, clickCount: 1 } });
    }
  }
  elStage.addEventListener("pointerup", finishPointer);
  elStage.addEventListener("pointercancel", finishPointer);
  elStage.addEventListener("contextmenu", (e) => e.preventDefault());

  elStage.addEventListener("wheel", (e) => {
    if (!state || state.status !== "active" || !hasFrame) return;
    const pt = mapClientPoint(e.clientX, e.clientY) || { x: Math.round(deviceW / 2), y: Math.round(deviceH / 2) };
    e.preventDefault();
    void sendInput({ event: { type: "wheel", x: pt.x, y: pt.y, deltaX: e.deltaX, deltaY: e.deltaY } });
  }, { passive: false });

  // Desktop keyboard capture when stage is focused
  elStage.addEventListener("keydown", (e) => {
    if (!state || state.status !== "active") return;
    if (e.key === "Shift" || e.key === "Control" || e.key === "Alt" || e.key === "Meta") return;
    e.preventDefault();
    const mods = (e.altKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.metaKey ? 4 : 0) | (e.shiftKey ? 8 : 0);
    if (e.key.length === 1 && (mods === 0 || mods === 8)) {
      void sendInput({ event: { type: "text", text: e.key } });
    } else {
      void sendInput({ event: { type: "key", key: e.key, code: e.code, modifiers: mods } });
    }
  });

  // Mobile/text input bar (never logs text)
  function submitTextBar() {
    const val = elInput.value;
    if (!val) return;
    elInput.value = "";
    void sendInput({ event: { type: "text", text: val } });
  }
  elSend.addEventListener("click", submitTextBar);
  elInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      if (elInput.value) {
        submitTextBar();
      } else {
        void sendInput({ event: { type: "key", key: "Enter" } });
      }
    }
  });
  elMask.addEventListener("click", () => {
    const masked = elInput.type === "password";
    elInput.type = masked ? "text" : "password";
    elMask.textContent = masked ? "Hide" : "Show";
  });

  document.querySelectorAll("[data-key]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const k = btn.getAttribute("data-key");
      if (k) void sendInput({ event: { type: "key", key: k } });
    });
  });

  document.getElementById("btn-scroll-up").addEventListener("click", () => {
    void sendInput({ event: { type: "wheel", x: Math.round(deviceW / 2), y: Math.round(deviceH / 2), deltaX: 0, deltaY: -360 } });
  });
  document.getElementById("btn-scroll-down").addEventListener("click", () => {
    void sendInput({ event: { type: "wheel", x: Math.round(deviceW / 2), y: Math.round(deviceH / 2), deltaX: 0, deltaY: 360 } });
  });
  document.getElementById("btn-back").addEventListener("click", () => void sendInput({ event: { type: "back" } }));
  document.getElementById("btn-fwd").addEventListener("click", () => void sendInput({ event: { type: "forward" } }));
  document.getElementById("btn-reload").addEventListener("click", () => void sendInput({ event: { type: "reload" } }));
  elZoom.addEventListener("click", () => {
    zoomed = !zoomed;
    applyZoomTransform();
  });
  elDone.addEventListener("click", () => void completeHandoff("done"));
  elCancel.addEventListener("click", () => void completeHandoff("cancelled"));
  window.addEventListener("resize", () => { if (zoomed) applyZoomTransform(); });

  // SSE stream reader via fetch (supports Authorization: Bearer header cleanly)
  async function connectStream() {
    if (streamAbort) streamAbort.abort();
    streamAbort = new AbortController();
    elConn.textContent = "connecting...";

    try {
      const resp = await fetch(basePath + "/stream", {
        method: "GET",
        headers: Object.assign({ Accept: "text/event-stream" }, authHeaders()),
        signal: streamAbort.signal,
      });
      if (!resp.ok || !resp.body) {
        elConn.textContent = "HTTP " + resp.status;
        if (resp.status === 401 || resp.status === 404) return;
        throw new Error("Stream HTTP " + resp.status);
      }

      elConn.textContent = "live";
      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true }).replace(/\\r\\n/g, "\\n");
        let sep;
        while ((sep = buffer.indexOf("\\n\\n")) !== -1) {
          const block = buffer.slice(0, sep);
          buffer = buffer.slice(sep + 2);
          handleSseBlock(block);
        }
      }
    } catch (err) {
      if (streamAbort && streamAbort.signal.aborted) return;
      elConn.textContent = "reconnecting...";
    }

    if (state && state.status === "active") {
      setTimeout(() => void connectStream(), 1200);
    }
  }

  function handleSseBlock(block) {
    let eventName = "message";
    const dataLines = [];
    for (const rawLine of block.split(/\\r?\\n/)) {
      if (!rawLine || rawLine.startsWith(":")) continue;
      if (rawLine.startsWith("event:")) {
        eventName = rawLine.slice(6).trim();
      } else if (rawLine.startsWith("data:")) {
        dataLines.push(rawLine.slice(5).trimStart());
      }
    }
    if (dataLines.length === 0) return;
    let parsed;
    try {
      parsed = JSON.parse(dataLines.join("\\n"));
    } catch {
      return;
    }

    if (eventName === "state") {
      renderState(parsed);
    } else if (eventName === "frame" && parsed && parsed.b64) {
      if (parsed.device_width > 0 && parsed.device_height > 0) {
        deviceW = parsed.device_width;
        deviceH = parsed.device_height;
      }
      elImg.src = "data:image/jpeg;base64," + parsed.b64;
      if (!hasFrame) {
        hasFrame = true;
        if (state && state.status === "active") elOverlay.classList.remove("show");
        if (zoomed) applyZoomTransform();
      }
    }
  }

  renderState(initialState);
  void connectStream();
})();
</script>
</body>
</html>`;
}
