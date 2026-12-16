import type { CdpTransport } from "./transport.ts";

/**
 * Hard architectural invariant: Runtime.enable is NEVER sent on any CDP session.
 * Calling Runtime.enable enables V8 inspector traps detected by Cloudflare Turnstile,
 * Akamai Bot Manager, and DataDome.
 */
export class StealthViolationError extends Error {
  constructor(method: string) {
    super(
      `HARD STEALTH INVARIANT VIOLATION: CDP method "${method}" is strictly forbidden in helium-pilot. ` +
        `Use Page.createIsolatedWorld + Runtime.evaluate(contextId) instead.`
    );
    this.name = "StealthViolationError";
  }
}

export class CdpProtocolError extends Error {
  constructor(
    public readonly method: string,
    public readonly code: number,
    message: string,
    public readonly data?: unknown
  ) {
    super(`CDP ${method} failed (${code}): ${message}`);
    this.name = "CdpProtocolError";
  }
}

interface PendingRequest {
  method: string;
  sessionId?: string;
  resolve: (result: Record<string, unknown>) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export type CdpEventHandler = (params: Record<string, unknown>, sessionId?: string) => void;

const FORBIDDEN_METHODS = new Set(["runtime.enable"]);

export function assertStealthMethodAllowed(method: string): void {
  const normalized = method.trim().toLowerCase();
  if (FORBIDDEN_METHODS.has(normalized)) {
    throw new StealthViolationError(method);
  }
}

export class CdpClient {
  private nextId = 0;
  private readonly pending = new Map<number, PendingRequest>();
  private readonly globalListeners = new Map<string, Set<CdpEventHandler>>();
  private readonly sessionListeners = new Map<string, Map<string, Set<CdpEventHandler>>>();
  private readonly closeListeners = new Set<(reason?: string) => void>();
  private commandCount = 0;
  private runtimeEnableAttempts = 0;

  constructor(public readonly transport: CdpTransport) {
    transport.onMessage((raw) => this.handleMessage(raw));
    transport.onClose((reason) => this.handleClose(reason));
  }

  get isOpen(): boolean {
    return this.transport.isOpen;
  }

  get stats(): {
    transport: string;
    commandCount: number;
    pendingCount: number;
    runtimeEnableAttempts: number;
  } {
    return {
      transport: this.transport.kind,
      commandCount: this.commandCount,
      pendingCount: this.pending.size,
      runtimeEnableAttempts: this.runtimeEnableAttempts,
    };
  }

  send<T = Record<string, unknown>>(
    method: string,
    params: Record<string, unknown> = {},
    sessionId?: string,
    timeoutMs = 15_000
  ): Promise<T> {
    if (method.trim().toLowerCase() === "runtime.enable") {
      this.runtimeEnableAttempts++;
      assertStealthMethodAllowed(method);
    }

    if (!this.transport.isOpen) {
      return Promise.reject(new Error(`CDP transport closed before sending ${method}`));
    }

    const id = ++this.nextId;
    this.commandCount++;

    const payload: Record<string, unknown> = { id, method };
    if (params && Object.keys(params).length > 0) {
      payload.params = params;
    }
    if (sessionId) {
      payload.sessionId = sessionId;
    }

    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout after ${timeoutMs}ms: ${method}${sessionId ? ` [${sessionId}]` : ""}`));
      }, timeoutMs);

      this.pending.set(id, {
        method,
        sessionId,
        resolve: resolve as (r: Record<string, unknown>) => void,
        reject,
        timer,
      });

      try {
        this.transport.send(JSON.stringify(payload));
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  session(sessionId: string): CdpSession {
    return new CdpSession(this, sessionId);
  }

  on(method: string, handler: CdpEventHandler): () => void {
    let set = this.globalListeners.get(method);
    if (!set) {
      set = new Set();
      this.globalListeners.set(method, set);
    }
    set.add(handler);
    return () => {
      set?.delete(handler);
      if (set && set.size === 0) this.globalListeners.delete(method);
    };
  }

  onSession(sessionId: string, method: string, handler: CdpEventHandler): () => void {
    let byMethod = this.sessionListeners.get(sessionId);
    if (!byMethod) {
      byMethod = new Map();
      this.sessionListeners.set(sessionId, byMethod);
    }
    let set = byMethod.get(method);
    if (!set) {
      set = new Set();
      byMethod.set(method, set);
    }
    set.add(handler);
    return () => {
      set?.delete(handler);
      if (set && set.size === 0) byMethod?.delete(method);
      if (byMethod && byMethod.size === 0) this.sessionListeners.delete(sessionId);
    };
  }

  clearSessionListeners(sessionId: string): void {
    this.sessionListeners.delete(sessionId);
  }

  onClose(handler: (reason?: string) => void): () => void {
    this.closeListeners.add(handler);
    return () => this.closeListeners.delete(handler);
  }

  close(): void {
    this.transport.close();
  }

  private handleMessage(raw: string): void {
    let msg: {
      id?: number;
      method?: string;
      params?: Record<string, unknown>;
      sessionId?: string;
      result?: Record<string, unknown>;
      error?: { code?: number; message?: string; data?: unknown };
    };
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }

    if (typeof msg.id === "number") {
      const req = this.pending.get(msg.id);
      if (!req) return;
      this.pending.delete(msg.id);
      clearTimeout(req.timer);

      if (msg.error) {
        req.reject(
          new CdpProtocolError(
            req.method,
            msg.error.code ?? -32000,
            msg.error.message ?? "Unknown CDP error",
            msg.error.data
          )
        );
      } else {
        req.resolve(msg.result ?? {});
      }
      return;
    }

    if (typeof msg.method === "string") {
      const params = msg.params ?? {};
      const sid = msg.sessionId;

      if (sid) {
        const byMethod = this.sessionListeners.get(sid);
        const handlers = byMethod?.get(msg.method);
        if (handlers) {
          for (const fn of [...handlers]) {
            try {
              fn(params, sid);
            } catch {
              // isolate listener errors
            }
          }
        }
      }

      const globals = this.globalListeners.get(msg.method);
      if (globals) {
        for (const fn of [...globals]) {
          try {
            fn(params, sid);
          } catch {
            // isolate listener errors
          }
        }
      }
    }
  }

  private handleClose(reason?: string): void {
    const err = new Error(`CDP connection closed${reason ? `: ${reason}` : ""}`);
    for (const [id, req] of this.pending) {
      clearTimeout(req.timer);
      req.reject(err);
      this.pending.delete(id);
    }
    this.sessionListeners.clear();
    for (const fn of [...this.closeListeners]) {
      try {
        fn(reason);
      } catch {
        // ignore
      }
    }
  }
}

export class CdpSession {
  constructor(
    public readonly client: CdpClient,
    public readonly sessionId: string
  ) {}

  send<T = Record<string, unknown>>(
    method: string,
    params: Record<string, unknown> = {},
    timeoutMs = 15_000
  ): Promise<T> {
    return this.client.send<T>(method, params, this.sessionId, timeoutMs);
  }

  on(method: string, handler: CdpEventHandler): () => void {
    return this.client.onSession(this.sessionId, method, handler);
  }
}
