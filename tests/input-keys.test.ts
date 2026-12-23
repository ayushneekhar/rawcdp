import { describe, expect, test } from "bun:test";
import type { CdpSession } from "../src/cdp/client.ts";
import {
  dispatchKeyPress,
  dispatchRemoteKey,
  dispatchTypeText,
  resolveKeySpec,
} from "../src/cdp/input.ts";

type Frame = { method: string; params: Record<string, unknown> };

function recorder(): { session: CdpSession; frames: Frame[] } {
  const frames: Frame[] = [];
  const session = {
    async send(method: string, params: Record<string, unknown> = {}) {
      frames.push({ method, params });
      return {};
    },
  } as unknown as CdpSession;
  return { session, frames };
}

/** Text the page would receive from a frame sequence. */
function insertedText(frames: Frame[]): string {
  return frames
    .filter((f) => f.method === "Input.insertText" || f.params.type === "keyDown")
    .map((f) => f.params.text)
    .join("");
}

const PRINTABLE = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i));
const PASSWORD = `!@#$%^&*()-_=+[]{}|;:'",.<>/?~`;

describe("resolveKeySpec", () => {
  test("no printable character collides with an editing, navigation or control VK code", () => {
    for (const ch of PRINTABLE) {
      const { keyCode, code, text, key } = resolveKeySpec(ch);
      expect(text).toBe(ch);
      expect(key).toBe(ch);
      expect(code).not.toBe("");
      // 33-47: PageUp/Down, End, Home, arrows, Insert, Delete, Help. 91-185: Meta, numpad, F-keys, locks.
      expect(keyCode === 32 || (keyCode >= 48 && keyCode <= 90) || keyCode >= 186).toBe(true);
    }
  });

  test.each([
    [".", "Period", 190, false],
    [">", "Period", 190, true],
    ["-", "Minus", 189, false],
    ["_", "Minus", 189, true],
    ["/", "Slash", 191, false],
    ["?", "Slash", 191, true],
    [",", "Comma", 188, false],
    ["<", "Comma", 188, true],
    [";", "Semicolon", 186, false],
    [":", "Semicolon", 186, true],
    ["=", "Equal", 187, false],
    ["+", "Equal", 187, true],
    ["`", "Backquote", 192, false],
    ["~", "Backquote", 192, true],
    ["[", "BracketLeft", 219, false],
    ["{", "BracketLeft", 219, true],
    ["\\", "Backslash", 220, false],
    ["|", "Backslash", 220, true],
    ["]", "BracketRight", 221, false],
    ["}", "BracketRight", 221, true],
    ["'", "Quote", 222, false],
    ['"', "Quote", 222, true],
    ["!", "Digit1", 49, true],
    ["@", "Digit2", 50, true],
    ["#", "Digit3", 51, true],
    ["$", "Digit4", 52, true],
    ["%", "Digit5", 53, true],
    ["^", "Digit6", 54, true],
    ["&", "Digit7", 55, true],
    ["*", "Digit8", 56, true],
    ["(", "Digit9", 57, true],
    [")", "Digit0", 48, true],
    ["7", "Digit7", 55, false],
    ["a", "KeyA", 65, false],
    ["A", "KeyA", 65, true],
    [" ", "Space", 32, false],
  ])("%s -> %s / %d (shift=%p)", (ch, code, keyCode, shift) => {
    const spec = resolveKeySpec(ch);
    expect({ code: spec.code, keyCode: spec.keyCode, shift: Boolean(spec.shift) }).toEqual({
      code,
      keyCode,
      shift,
    });
  });

  test("named keys keep their VK codes; characters off the layout claim none", () => {
    expect(resolveKeySpec("Delete").keyCode).toBe(46);
    expect(resolveKeySpec("ArrowLeft").keyCode).toBe(37);
    expect(resolveKeySpec("F5").keyCode).toBe(116);
    for (const ch of ["é", "ı", "日", "🔐"]) {
      expect(resolveKeySpec(ch)).toEqual({ key: ch, code: "", keyCode: 0, text: ch });
    }
  });
});

describe("dispatchTypeText", () => {
  test.each(["a.user-name01@example.com", PASSWORD, PRINTABLE.join("")])(
    "keystrokes=true sends %s verbatim as key events",
    async (text) => {
      const { session, frames } = recorder();
      await dispatchTypeText(session, text, { keystrokes: true });
      expect(insertedText(frames)).toBe(text);
      expect(frames.every((f) => f.method === "Input.dispatchKeyEvent")).toBe(true);
      expect(frames.length).toBe(text.length * 2);
    },
    15_000
  );

  test("sets Shift on both keyDown and keyUp only where the layout needs it", async () => {
    const { session, frames } = recorder();
    await dispatchTypeText(session, "aA2@.>", { keystrokes: true });
    expect(frames.map((f) => f.params.modifiers)).toEqual([0, 0, 8, 8, 0, 0, 8, 8, 0, 0, 8, 8]);
  });

  test("characters off the layout use insertText, in order", async () => {
    const { session, frames } = recorder();
    await dispatchTypeText(session, "a.é🔐\t-", { keystrokes: true });
    expect(insertedText(frames)).toBe("a.é🔐\t-");
    expect(frames.filter((f) => f.method === "Input.insertText").map((f) => f.params)).toEqual([
      { text: "é" },
      { text: "🔐" },
      { text: "\t" },
    ]);
  });

  test("each line break is one Enter", async () => {
    const { session, frames } = recorder();
    await dispatchTypeText(session, "a\r\nb\nc", { keystrokes: true });
    expect(insertedText(frames)).toBe("a\rb\rc");
  });

  test("keystrokes=false sends one verbatim insertText", async () => {
    const { session, frames } = recorder();
    await dispatchTypeText(session, PASSWORD);
    expect(frames).toEqual([{ method: "Input.insertText", params: { text: PASSWORD } }]);
  });
});

describe("single key dispatch", () => {
  test("bare shifted characters imply Shift; explicit chords are untouched", async () => {
    const { session, frames } = recorder();
    await dispatchKeyPress(session, "!");
    await dispatchKeyPress(session, "Control+A");
    await dispatchRemoteKey(session, "?");
    await dispatchRemoteKey(session, "A", { modifiers: 0 });
    expect(
      frames.filter((f) => f.params.type !== "keyUp").map((f) => [f.params.modifiers, f.params.text])
    ).toEqual([
      [8, "!"],
      [2, undefined],
      [8, "?"],
      [0, "A"],
    ]);
  });

  test("characters off the layout use insertText", async () => {
    const { session, frames } = recorder();
    await dispatchKeyPress(session, "é");
    await dispatchRemoteKey(session, "🔐");
    expect(frames.map((f) => [f.method, f.params.text])).toEqual([
      ["Input.insertText", "é"],
      ["Input.insertText", "🔐"],
    ]);
  });
});
