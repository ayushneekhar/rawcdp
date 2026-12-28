import type { CdpSession } from "./client.ts";

interface IsolatedWorldEntry {
  frameId: string;
  contextId: number;
}

/**
 * Evaluates JavaScript in a stealth isolated world via Page.createIsolatedWorld
 * + Runtime.evaluate({ contextId }) — NEVER calling Runtime.enable and NEVER
 * leaking into the page's main JavaScript world.
 *
 * Caches executionContextId per frameId to avoid an extra CDP round-trip on
 * repeated extractions / actionability checks, automatically recreating if
 * navigation invalidates the context.
 */
export class IsolatedWorldManager {
  private readonly cache = new Map<string, IsolatedWorldEntry>();
  private mainFrameId?: string;
  private readonly unsubs: Array<() => void> = [];

  constructor(private readonly session: CdpSession, private readonly boundFrameId?: string) {
    this.unsubs.push(
      session.on("Page.frameNavigated", (params) => {
        const frame = params.frame as { id?: string; parentId?: string } | undefined;
        if (!frame?.id) return;
        this.cache.delete(frame.id);
        if (!frame.parentId) {
          this.mainFrameId = frame.id;
          // Top-level navigation invalidates all child frames too
          this.cache.clear();
        }
      })
    );
    this.unsubs.push(
      session.on("Page.frameDetached", (params) => {
        const frameId = params.frameId as string | undefined;
        if (frameId) this.cache.delete(frameId);
      })
    );
  }

  dispose(): void {
    for (const u of this.unsubs) u();
    this.unsubs.length = 0;
    this.cache.clear();
  }

  invalidate(frameId?: string): void {
    if (frameId) {
      this.cache.delete(frameId);
    } else {
      this.cache.clear();
      this.mainFrameId = undefined;
    }
  }

  async getMainFrameId(): Promise<string> {
    if (this.boundFrameId) return this.boundFrameId;
    if (this.mainFrameId) return this.mainFrameId;
    const res = await this.session.send<{ frameTree?: { frame?: { id?: string } } }>(
      "Page.getFrameTree"
    );
    const id = res.frameTree?.frame?.id;
    if (!id) throw new Error("Unable to determine main frameId from Page.getFrameTree");
    this.mainFrameId = id;
    return id;
  }

  async getContextId(frameId?: string): Promise<number> {
    const fid = frameId ?? (await this.getMainFrameId());
    const cached = this.cache.get(fid);
    if (cached) return cached.contextId;

    const res = await this.session.send<{ executionContextId: number }>(
      "Page.createIsolatedWorld",
      {
        frameId: fid,
        worldName: "",
        grantUniveralAccess: false,
      }
    );
    const contextId = res.executionContextId;
    this.cache.set(fid, { frameId: fid, contextId });
    return contextId;
  }

  async evaluate<T = unknown>(
    expression: string,
    opts: { frameId?: string; timeoutMs?: number; awaitPromise?: boolean } = {}
  ): Promise<T> {
    const fid = opts.frameId ?? (await this.getMainFrameId());
    const awaitPromise = opts.awaitPromise ?? true;
    const timeoutMs = opts.timeoutMs ?? 15_000;

    for (let attempt = 0; attempt < 2; attempt++) {
      const contextId = await this.getContextId(fid);
      try {
        const res = await this.session.send<{
          result?: { type?: string; value?: T; description?: string; subtype?: string };
          exceptionDetails?: { text?: string; exception?: { description?: string; value?: unknown } };
        }>(
          "Runtime.evaluate",
          {
            contextId,
            expression,
            returnByValue: true,
            awaitPromise,
            userGesture: false,
          },
          timeoutMs
        );

        if (res.exceptionDetails) {
          const detail =
            res.exceptionDetails.exception?.description ??
            String(res.exceptionDetails.exception?.value ?? res.exceptionDetails.text ?? "JS exception");
          throw new Error(`Isolated eval error: ${detail}`);
        }
        return res.result?.value as T;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const stale =
          msg.includes("Cannot find context") ||
          msg.includes("Execution context was destroyed") ||
          msg.includes("No frame for given id");
        if (stale && attempt === 0) {
          this.cache.delete(fid);
          if (!opts.frameId) this.mainFrameId = undefined;
          continue;
        }
        throw err;
      }
    }
    throw new Error("Isolated eval failed after retry");
  }

  async callFunctionOnNode<T = unknown>(
    backendNodeId: number,
    functionDeclaration: string,
    args: unknown[] = [],
    opts: { frameId?: string; timeoutMs?: number } = {}
  ): Promise<T> {
    const fid = opts.frameId ?? (await this.getMainFrameId());
    const timeoutMs = opts.timeoutMs ?? 10_000;

    for (let attempt = 0; attempt < 2; attempt++) {
      const contextId = await this.getContextId(fid);
      let objectId: string | undefined;
      try {
        const resolved = await this.session.send<{ object?: { objectId?: string } }>(
          "DOM.resolveNode",
          { backendNodeId, executionContextId: contextId },
          timeoutMs
        );
        objectId = resolved.object?.objectId;
        if (!objectId) {
          throw new Error(`DOM.resolveNode returned no objectId for backendNodeId=${backendNodeId}`);
        }

        const res = await this.session.send<{
          result?: { value?: T };
          exceptionDetails?: { text?: string; exception?: { description?: string } };
        }>(
          "Runtime.callFunctionOn",
          {
            objectId,
            functionDeclaration,
            arguments: args.map((v) => ({ value: v })),
            returnByValue: true,
            awaitPromise: true,
          },
          timeoutMs
        );

        if (res.exceptionDetails) {
          throw new Error(
            res.exceptionDetails.exception?.description ?? res.exceptionDetails.text ?? "callFunctionOn failed"
          );
        }
        return res.result?.value as T;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (attempt === 0 && (msg.includes("Cannot find context") || msg.includes("Execution context"))) {
          this.cache.delete(fid);
          continue;
        }
        throw err;
      } finally {
        if (objectId) {
          this.session.send("Runtime.releaseObject", { objectId }, 3000).catch(() => {});
        }
      }
    }
    throw new Error("callFunctionOnNode failed after retry");
  }
}
