import type { CdpSession } from "./client.ts";
/**
 * Evaluates JavaScript in a stealth isolated world via Page.createIsolatedWorld
 * + Runtime.evaluate({ contextId }) — NEVER calling Runtime.enable and NEVER
 * leaking into the page's main JavaScript world.
 *
 * Caches executionContextId per frameId to avoid an extra CDP round-trip on
 * repeated extractions / actionability checks, automatically recreating if
 * navigation invalidates the context.
 */
export declare class IsolatedWorldManager {
    private readonly session;
    private readonly boundFrameId?;
    private readonly cache;
    private mainFrameId?;
    private readonly unsubs;
    constructor(session: CdpSession, boundFrameId?: string | undefined);
    dispose(): void;
    invalidate(frameId?: string): void;
    getMainFrameId(): Promise<string>;
    getContextId(frameId?: string): Promise<number>;
    evaluate<T = unknown>(expression: string, opts?: {
        frameId?: string;
        timeoutMs?: number;
        awaitPromise?: boolean;
    }): Promise<T>;
    callFunctionOnNode<T = unknown>(backendNodeId: number, functionDeclaration: string, args?: unknown[], opts?: {
        frameId?: string;
        timeoutMs?: number;
    }): Promise<T>;
}
