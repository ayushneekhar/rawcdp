import type { Readable, Writable } from "node:stream";
export type TransportKind = "pipe" | "ws" | "mock";
export interface CdpTransport {
    readonly kind: TransportKind;
    readonly isOpen: boolean;
    send(rawJson: string): void;
    onMessage(cb: (rawJson: string) => void): void;
    onClose(cb: (reason?: string) => void): void;
    close(): void;
}
/**
 * Chromium `--remote-debugging-pipe` transport over FD 3 (write) / FD 4 (read).
 * Messages are NUL (\0)-delimited UTF-8 JSON frames.
 * Zero TCP port opened; fastest possible local IPC.
 */
export declare class PipeTransport implements CdpTransport {
    private readonly writer;
    private readonly reader;
    readonly kind: TransportKind;
    private open;
    private messageCb?;
    private closeCb?;
    private pendingChunks;
    private closedNotified;
    constructor(writer: Writable, reader: Readable);
    get isOpen(): boolean;
    onMessage(cb: (rawJson: string) => void): void;
    onClose(cb: (reason?: string) => void): void;
    send(rawJson: string): void;
    close(): void;
    private handleChunk;
    private notifyClose;
}
/**
 * Standard WebSocket CDP transport (used for `--cdp-url` attach mode or `--transport ws`).
 */
export declare class WsTransport implements CdpTransport {
    private readonly ws;
    readonly kind: TransportKind;
    private open;
    private messageCb?;
    private closeCb?;
    private closedNotified;
    private constructor();
    static connect(wsUrl: string, timeoutMs?: number): Promise<WsTransport>;
    get isOpen(): boolean;
    onMessage(cb: (rawJson: string) => void): void;
    onClose(cb: (reason?: string) => void): void;
    send(rawJson: string): void;
    close(): void;
    private notifyClose;
}
/**
 * Deterministic in-memory transport for unit tests.
 */
export declare class MockTransport implements CdpTransport {
    private readonly handler;
    readonly kind: TransportKind;
    private open;
    private messageCb?;
    private closeCb?;
    readonly sentFrames: Array<{
        id: number;
        method: string;
        params?: unknown;
        sessionId?: string;
    }>;
    constructor(handler: (frame: {
        id: number;
        method: string;
        params?: Record<string, unknown>;
        sessionId?: string;
    }) => unknown | Promise<unknown>);
    get isOpen(): boolean;
    onMessage(cb: (rawJson: string) => void): void;
    onClose(cb: (reason?: string) => void): void;
    send(rawJson: string): void;
    emitEvent(method: string, params?: Record<string, unknown>, sessionId?: string): void;
    close(): void;
}
