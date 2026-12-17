import { platform } from "node:os";
import type { CdpSession } from "./client.ts";

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function randBetween(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

export interface RectBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function jitterPointInRect(box: RectBox): { x: number; y: number } {
  const padX = Math.min(box.width * 0.25, 12);
  const padY = Math.min(box.height * 0.25, 8);
  const minX = box.x + padX;
  const maxX = box.x + Math.max(padX, box.width - padX);
  const minY = box.y + padY;
  const maxY = box.y + Math.max(padY, box.height - padY);
  return {
    x: Math.round(randBetween(minX, maxX)),
    y: Math.round(randBetween(minY, maxY)),
  };
}

export async function dispatchClick(
  session: CdpSession,
  x: number,
  y: number,
  opts: { button?: "left" | "right" | "middle"; double?: boolean; jitter?: boolean } = {}
): Promise<{ x: number; y: number }> {
  const button = opts.button ?? "left";
  const buttonsMask = button === "left" ? 1 : button === "right" ? 2 : 4;
  const px = opts.jitter ? Math.round(x + randBetween(-1.5, 1.5)) : Math.round(x);
  const py = opts.jitter ? Math.round(y + randBetween(-1.5, 1.5)) : Math.round(y);

  await session.send("Input.dispatchMouseEvent", {
    type: "mouseMoved",
    x: px,
    y: py,
    button: "none",
    buttons: 0,
  });
  await sleep(Math.round(randBetween(15, 38)));

  const clicks = opts.double ? 2 : 1;
  for (let i = 1; i <= clicks; i++) {
    await session.send("Input.dispatchMouseEvent", {
      type: "mousePressed",
      x: px,
      y: py,
      button,
      buttons: buttonsMask,
      clickCount: i,
    });
    await sleep(Math.round(randBetween(18, 46)));
    await session.send("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x: px,
      y: py,
      button,
      buttons: 0,
      clickCount: i,
    });
    if (i < clicks) {
      await sleep(Math.round(randBetween(25, 55)));
    }
  }
  return { x: px, y: py };
}

export async function dispatchHover(session: CdpSession, x: number, y: number): Promise<void> {
  await session.send("Input.dispatchMouseEvent", {
    type: "mouseMoved",
    x: Math.round(x),
    y: Math.round(y),
    button: "none",
    buttons: 0,
  });
}

export async function dispatchDrag(
  session: CdpSession,
  from: { x: number; y: number },
  to: { x: number; y: number },
  steps = 10
): Promise<void> {
  const n = Math.max(2, Math.min(steps, 60));
  await session.send("Input.dispatchMouseEvent", {
    type: "mouseMoved",
    x: Math.round(from.x),
    y: Math.round(from.y),
    button: "none",
    buttons: 0,
  });
  await sleep(20);
  await session.send("Input.dispatchMouseEvent", {
    type: "mousePressed",
    x: Math.round(from.x),
    y: Math.round(from.y),
    button: "left",
    buttons: 1,
    clickCount: 1,
  });
  await sleep(25);

  for (let i = 1; i <= n; i++) {
    const t = i / n;
    const cx = Math.round(from.x + (to.x - from.x) * t);
    const cy = Math.round(from.y + (to.y - from.y) * t);
    await session.send("Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x: cx,
      y: cy,
      button: "left",
      buttons: 1,
    });
    await sleep(14);
  }

  await session.send("Input.dispatchMouseEvent", {
    type: "mouseReleased",
    x: Math.round(to.x),
    y: Math.round(to.y),
    button: "left",
    buttons: 0,
    clickCount: 1,
  });
}

export async function dispatchWheel(
  session: CdpSession,
  x: number,
  y: number,
  deltaX: number,
  deltaY: number
): Promise<void> {
  await session.send("Input.dispatchMouseEvent", {
    type: "mouseWheel",
    x: Math.round(x),
    y: Math.round(y),
    deltaX,
    deltaY,
  });
}

export interface KeySpec {
  key: string;
  code: string;
  keyCode: number;
  text?: string;
}

export type KeyModifierInput =
  | number
  | string[]
  | { alt?: boolean; ctrl?: boolean; control?: boolean; meta?: boolean; shift?: boolean };

const KEY_MAP: Record<string, KeySpec> = {
  enter: { key: "Enter", code: "Enter", keyCode: 13, text: "\r" },
  return: { key: "Enter", code: "Enter", keyCode: 13, text: "\r" },
  tab: { key: "Tab", code: "Tab", keyCode: 9 },
  escape: { key: "Escape", code: "Escape", keyCode: 27 },
  esc: { key: "Escape", code: "Escape", keyCode: 27 },
  backspace: { key: "Backspace", code: "Backspace", keyCode: 8 },
  delete: { key: "Delete", code: "Delete", keyCode: 46 },
  space: { key: " ", code: "Space", keyCode: 32, text: " " },
  " ": { key: " ", code: "Space", keyCode: 32, text: " " },
  arrowup: { key: "ArrowUp", code: "ArrowUp", keyCode: 38 },
  up: { key: "ArrowUp", code: "ArrowUp", keyCode: 38 },
  arrowdown: { key: "ArrowDown", code: "ArrowDown", keyCode: 40 },
  down: { key: "ArrowDown", code: "ArrowDown", keyCode: 40 },
  arrowleft: { key: "ArrowLeft", code: "ArrowLeft", keyCode: 37 },
  left: { key: "ArrowLeft", code: "ArrowLeft", keyCode: 37 },
  arrowright: { key: "ArrowRight", code: "ArrowRight", keyCode: 39 },
  right: { key: "ArrowRight", code: "ArrowRight", keyCode: 39 },
  home: { key: "Home", code: "Home", keyCode: 36 },
  end: { key: "End", code: "End", keyCode: 35 },
  pageup: { key: "PageUp", code: "PageUp", keyCode: 33 },
  pagedown: { key: "PageDown", code: "PageDown", keyCode: 34 },
  insert: { key: "Insert", code: "Insert", keyCode: 45 },
};

export const MODIFIER_BITS: Record<string, number> = {
  alt: 1,
  control: 2,
  ctrl: 2,
  meta: 4,
  cmd: 4,
  command: 4,
  shift: 8,
};

export function parseKeyModifiers(input?: KeyModifierInput): number {
  if (input === undefined || input === null) return 0;
  if (typeof input === "number") {
    return Number.isFinite(input) ? Math.max(0, Math.min(15, Math.trunc(input))) : 0;
  }
  if (Array.isArray(input)) {
    let bits = 0;
    for (const name of input) {
      if (typeof name !== "string") continue;
      const bit = MODIFIER_BITS[name.trim().toLowerCase()];
      if (bit) bits |= bit;
    }
    return bits;
  }
  let bits = 0;
  if (input.alt) bits |= 1;
  if (input.ctrl || input.control) bits |= 2;
  if (input.meta) bits |= 4;
  if (input.shift) bits |= 8;
  return bits;
}

export function resolveKeySpec(keyToken: string): KeySpec {
  const lower = keyToken.toLowerCase();
  const mapped = KEY_MAP[lower];
  if (mapped) return mapped;

  if (/^f([1-9]|1[0-2])$/i.test(keyToken)) {
    const n = Number.parseInt(keyToken.slice(1), 10);
    return { key: `F${n}`, code: `F${n}`, keyCode: 111 + n };
  }

  if (keyToken.length === 1) {
    const ch = keyToken;
    const upper = ch.toUpperCase();
    const codePoint = upper.charCodeAt(0);
    const isLetter = codePoint >= 65 && codePoint <= 90;
    const isDigit = codePoint >= 48 && codePoint <= 57;
    return {
      key: ch,
      code: isLetter ? `Key${upper}` : isDigit ? `Digit${ch}` : "",
      keyCode: codePoint,
      text: ch,
    };
  }

  return { key: keyToken, code: keyToken, keyCode: 0 };
}

/**
 * Dispatch a key or chord (e.g. "Enter", "Control+a", "Shift+Tab").
 * Uses genuine isTrusted:true CDP Input.dispatchKeyEvent.
 */
export async function dispatchKeyPress(session: CdpSession, combo: string): Promise<void> {
  const parts = combo.split("+").map((p) => p.trim()).filter(Boolean);
  let modifiers = 0;
  let mainToken = combo;

  if (parts.length > 1) {
    mainToken = parts[parts.length - 1]!;
    for (let i = 0; i < parts.length - 1; i++) {
      const bit = MODIFIER_BITS[parts[i]!.toLowerCase()];
      if (bit) modifiers |= bit;
    }
  }

  const spec = resolveKeySpec(mainToken);
  const sendText = modifiers === 0 || modifiers === 8 ? spec.text : undefined;

  await session.send("Input.dispatchKeyEvent", {
    type: sendText ? "keyDown" : "rawKeyDown",
    modifiers,
    key: spec.key,
    code: spec.code,
    windowsVirtualKeyCode: spec.keyCode,
    nativeVirtualKeyCode: spec.keyCode,
    text: sendText,
    unmodifiedText: sendText,
  });

  await sleep(Math.round(randBetween(12, 26)));

  await session.send("Input.dispatchKeyEvent", {
    type: "keyUp",
    modifiers,
    key: spec.key,
    code: spec.code,
    windowsVirtualKeyCode: spec.keyCode,
    nativeVirtualKeyCode: spec.keyCode,
  });
}

/**
 * Dispatch a low-latency remote keyDown + keyUp pair for interactive handoff.
 * Accepts special keys ("Enter", "Backspace", "Tab", "Escape", "ArrowUp", etc.),
 * key chords ("Control+a"), and optional explicit modifier bitmasks/arrays/flags.
 * Never logs or persists key payloads.
 */
export async function dispatchRemoteKey(
  session: CdpSession,
  keyInput: string,
  opts: { code?: string; modifiers?: KeyModifierInput } = {}
): Promise<void> {
  const parts = keyInput.includes("+") && keyInput.length > 1
    ? keyInput.split("+").map((p) => p.trim()).filter(Boolean)
    : [keyInput];

  let modifiers = parseKeyModifiers(opts.modifiers);
  let mainToken = keyInput;

  if (parts.length > 1) {
    mainToken = parts[parts.length - 1]!;
    for (let i = 0; i < parts.length - 1; i++) {
      const bit = MODIFIER_BITS[parts[i]!.toLowerCase()];
      if (bit) modifiers |= bit;
    }
  }

  const spec = resolveKeySpec(mainToken);
  const code = opts.code || spec.code;
  const sendText = modifiers === 0 || modifiers === 8 ? spec.text : undefined;

  const downParams: Record<string, unknown> = {
    type: "keyDown",
    modifiers,
    key: spec.key,
    code,
    windowsVirtualKeyCode: spec.keyCode,
    nativeVirtualKeyCode: spec.keyCode,
  };
  if (sendText !== undefined) {
    downParams.text = sendText;
    downParams.unmodifiedText = sendText;
  }

  await session.send("Input.dispatchKeyEvent", downParams);
  await session.send("Input.dispatchKeyEvent", {
    type: "keyUp",
    modifiers,
    key: spec.key,
    code,
    windowsVirtualKeyCode: spec.keyCode,
    nativeVirtualKeyCode: spec.keyCode,
  });
}

/**
 * React 18/19 controlled-input-safe field clearing via real keyboard shortcuts
 * (Ctrl+A / Cmd+A -> Backspace), never mutating `.value` directly.
 */
export async function clearFocusedInput(session: CdpSession): Promise<void> {
  const selectAllCombo = platform() === "darwin" ? "Meta+a" : "Control+a";
  await dispatchKeyPress(session, selectAllCombo);
  await sleep(15);
  await dispatchKeyPress(session, "Backspace");
  await sleep(15);
}

/**
 * Type text into the currently focused element using trusted CDP events.
 * - Default (keystrokes=false): fast Input.insertText (isTrusted: true)
 * - keystrokes=true: per-character keyDown/char/keyUp with natural cadence (for strict banking/React inputs)
 */
export async function dispatchTypeText(
  session: CdpSession,
  text: string,
  opts: { keystrokes?: boolean } = {}
): Promise<void> {
  if (!opts.keystrokes) {
    await session.send("Input.insertText", { text });
    return;
  }

  for (const ch of text) {
    if (ch === "\n" || ch === "\r") {
      await dispatchKeyPress(session, "Enter");
      continue;
    }
    const spec = resolveKeySpec(ch);
    await session.send("Input.dispatchKeyEvent", {
      type: "keyDown",
      key: spec.key,
      code: spec.code,
      windowsVirtualKeyCode: spec.keyCode,
      nativeVirtualKeyCode: spec.keyCode,
      text: ch,
      unmodifiedText: ch,
    });
    await session.send("Input.dispatchKeyEvent", {
      type: "keyUp",
      key: spec.key,
      code: spec.code,
      windowsVirtualKeyCode: spec.keyCode,
      nativeVirtualKeyCode: spec.keyCode,
    });
    await sleep(Math.round(randBetween(14, 38)));
  }
}
