import type { CdpSession } from "./client.ts";
export interface RectBox {
    x: number;
    y: number;
    width: number;
    height: number;
}
export declare function jitterPointInRect(box: RectBox): {
    x: number;
    y: number;
};
export declare function dispatchClick(session: CdpSession, x: number, y: number, opts?: {
    button?: "left" | "right" | "middle";
    double?: boolean;
    jitter?: boolean;
}): Promise<{
    x: number;
    y: number;
}>;
export declare function dispatchHover(session: CdpSession, x: number, y: number): Promise<void>;
export declare function dispatchDrag(session: CdpSession, from: {
    x: number;
    y: number;
}, to: {
    x: number;
    y: number;
}, steps?: number): Promise<void>;
export declare function dispatchWheel(session: CdpSession, x: number, y: number, deltaX: number, deltaY: number): Promise<void>;
export interface KeySpec {
    key: string;
    code: string;
    /** Windows virtual-key code (NOT an ASCII code point). 0 when no physical key is known. */
    keyCode: number;
    text?: string;
    /** True when producing `text` on a US-QWERTY layout requires Shift. */
    shift?: boolean;
}
export type KeyModifierInput = number | string[] | {
    alt?: boolean;
    ctrl?: boolean;
    control?: boolean;
    meta?: boolean;
    shift?: boolean;
};
export declare const MODIFIER_BITS: Record<string, number>;
export declare function parseKeyModifiers(input?: KeyModifierInput): number;
export declare function resolveKeySpec(keyToken: string): KeySpec;
/**
 * Dispatch a key or chord (e.g. "Enter", "Control+a", "Shift+Tab").
 * Uses genuine isTrusted:true CDP Input.dispatchKeyEvent.
 */
export declare function dispatchKeyPress(session: CdpSession, combo: string): Promise<void>;
/**
 * Dispatch a low-latency remote keyDown + keyUp pair for interactive handoff.
 * Accepts special keys ("Enter", "Backspace", "Tab", "Escape", "ArrowUp", etc.),
 * key chords ("Control+a"), and optional explicit modifier bitmasks/arrays/flags.
 * Never logs or persists key payloads.
 */
export declare function dispatchRemoteKey(session: CdpSession, keyInput: string, opts?: {
    code?: string;
    modifiers?: KeyModifierInput;
}): Promise<void>;
/**
 * React 18/19 controlled-input-safe field clearing via real keyboard shortcuts
 * (Ctrl+A / Cmd+A -> Backspace), never mutating `.value` directly.
 */
export declare function clearFocusedInput(session: CdpSession): Promise<void>;
/**
 * Type text into the currently focused element using trusted CDP events.
 * - Default (keystrokes=false): fast Input.insertText (isTrusted: true)
 * - keystrokes=true: per-character keyDown/char/keyUp with natural cadence (for strict banking/React inputs).
 *   Characters with no US-QWERTY key (Unicode, emoji, tab) fall back to Input.insertText.
 * Both modes produce the same text.
 */
export declare function dispatchTypeText(session: CdpSession, text: string, opts?: {
    keystrokes?: boolean;
}): Promise<void>;
