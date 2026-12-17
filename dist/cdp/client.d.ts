import type { CdpTransport } from "./transport.ts";
/**
 * Hard architectural invariant: Runtime.enable is NEVER sent on any CDP session.
 * Calling Runtime.enable enables V8 inspector traps detected by Cloudflare Turnstile,
 * Akamai Bot Manager, and DataDome.
 */
export declare class StealthViolationError extends Error {
    constructor(method: string);
}
export declare class CdpProtocolError extends Error {
    readonly method: string;
    readonly code: number;
    readonly data?: unknown;
    constructor(method: string, code: number, message: string, data?: unknown);
}
export type CdpEventHandler = (params: Record<string, unknown>, sessionId?: string) => void;
export declare function assertStealthMethodAllowed(method: string): void;
export declare class CdpClient {
    readonly transport: CdpTransport;
    private nextId;
    private readonly pending;
    private readonly globalListeners;
    private readonly sessionListeners;
    private readonly closeListeners;
    private commandCount;
    private runtimeEnableAttempts;
    constructor(transport: CdpTransport);
    get isOpen(): boolean;
    get stats(): {
        transport: string;
        commandCount: number;
        pendingCount: number;
        runtimeEnableAttempts: number;
    };
    send<T = Record<string, unknown>>(method: string, params?: Record<string, unknown>, sessionId?: string, timeoutMs?: number): Promise<T>;
    session(sessionId: string): CdpSession;
    on(method: string, handler: CdpEventHandler): () => void;
    onSession(sessionId: string, method: string, handler: CdpEventHandler): () => void;
    clearSessionListeners(sessionId: string): void;
    onClose(handler: (reason?: string) => void): () => void;
    close(): void;
    private handleMessage;
    private handleClose;
}
export declare class CdpSession {
    readonly client: CdpClient;
    readonly sessionId: string;
    constructor(client: CdpClient, sessionId: string);
    send<T = Record<string, unknown>>(method: string, params?: Record<string, unknown>, timeoutMs?: number): Promise<T>;
    on(method: string, handler: CdpEventHandler): () => void;
}
