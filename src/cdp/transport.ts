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
export class PipeTransport implements CdpTransport {
  readonly kind: TransportKind = "pipe";
  private open = true;
  private messageCb?: (rawJson: string) => void;
  private closeCb?: (reason?: string) => void;
  private pendingChunks: Buffer[] = [];
  private closedNotified = false;

  constructor(
    private readonly writer: Writable,
    private readonly reader: Readable
  ) {
    this.reader.on("data", (chunk: Buffer | string) => {
      const buf = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
      this.handleChunk(buf);
    });

    this.reader.on("end", () => this.notifyClose("pipe reader ended"));
    this.reader.on("close", () => this.notifyClose("pipe reader closed"));
    this.reader.on("error", (err: Error) => this.notifyClose(`pipe reader error: ${err.message}`));
    this.writer.on("error", (err: Error) => this.notifyClose(`pipe writer error: ${err.message}`));
    this.writer.on("close", () => this.notifyClose("pipe writer closed"));
  }

  get isOpen(): boolean {
    return this.open;
  }

  onMessage(cb: (rawJson: string) => void): void {
    this.messageCb = cb;
  }

  onClose(cb: (reason?: string) => void): void {
    this.closeCb = cb;
  }

  send(rawJson: string): void {
    if (!this.open) {
      throw new Error("CDP PipeTransport is closed");
    }
    this.writer.write(`${rawJson}\0`);
  }

  close(): void {
    if (!this.open) return;
    this.open = false;
    try {
      this.writer.end();
    } catch {
      // ignore
    }
    try {
      this.reader.destroy();
    } catch {
      // ignore
    }
    this.notifyClose("closed by caller");
  }

  private handleChunk(chunk: Buffer): void {
    let offset = 0;
    const len = chunk.length;

    while (offset < len) {
      const zeroIdx = chunk.indexOf(0, offset);
      if (zeroIdx === -1) {
        // Incomplete frame tail: stash slice without copying yet
        this.pendingChunks.push(offset === 0 ? chunk : chunk.subarray(offset));
        return;
      }

      let frame: string;
      if (this.pendingChunks.length === 0) {
        // Fast zero-concat path when frame begins and ends within this chunk
        frame = chunk.toString("utf8", offset, zeroIdx);
      } else {
        if (zeroIdx > offset) {
          this.pendingChunks.push(chunk.subarray(offset, zeroIdx));
        }
        frame = Buffer.concat(this.pendingChunks).toString("utf8");
        this.pendingChunks = [];
      }

      offset = zeroIdx + 1;
      if (frame.length > 0 && this.messageCb) {
        this.messageCb(frame);
      }
    }
  }

  private notifyClose(reason: string): void {
    this.open = false;
    if (this.closedNotified) return;
    this.closedNotified = true;
    this.pendingChunks = [];
    this.closeCb?.(reason);
  }
}

/**
 * Standard WebSocket CDP transport (used for `--cdp-url` attach mode or `--transport ws`).
 */
export class WsTransport implements CdpTransport {
  readonly kind: TransportKind = "ws";
  private open = false;
  private messageCb?: (rawJson: string) => void;
  private closeCb?: (reason?: string) => void;
  private closedNotified = false;

  private constructor(private readonly ws: WebSocket) {
    this.open = ws.readyState === WebSocket.OPEN;

    ws.addEventListener("message", (ev) => {
      const data = typeof ev.data === "string" ? ev.data : String(ev.data);
      if (data.length > 0 && this.messageCb) {
        this.messageCb(data);
      }
    });

    ws.addEventListener("close", (ev) => {
      this.notifyClose(`ws closed (code=${ev.code}${ev.reason ? ` ${ev.reason}` : ""})`);
    });

    ws.addEventListener("error", () => {
      this.notifyClose("ws error");
    });
  }

  static connect(wsUrl: string, timeoutMs = 8000): Promise<WsTransport> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      let settled = false;

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try {
          ws.close();
        } catch {
          // ignore
        }
        reject(new Error(`Timed out connecting to CDP WebSocket after ${timeoutMs}ms: ${wsUrl}`));
      }, timeoutMs);

      ws.addEventListener(
        "open",
        () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(new WsTransport(ws));
        },
        { once: true }
      );

      ws.addEventListener(
        "error",
        () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          reject(new Error(`Failed to connect to CDP WebSocket: ${wsUrl}`));
        },
        { once: true }
      );
    });
  }

  get isOpen(): boolean {
    return this.open && this.ws.readyState === WebSocket.OPEN;
  }

  onMessage(cb: (rawJson: string) => void): void {
    this.messageCb = cb;
  }

  onClose(cb: (reason?: string) => void): void {
    this.closeCb = cb;
  }

  send(rawJson: string): void {
    if (!this.isOpen) {
      throw new Error("CDP WsTransport is closed");
    }
    this.ws.send(rawJson);
  }

  close(): void {
    if (!this.open) return;
    this.open = false;
    try {
      this.ws.close();
    } catch {
      // ignore
    }
    this.notifyClose("closed by caller");
  }

  private notifyClose(reason: string): void {
    this.open = false;
    if (this.closedNotified) return;
    this.closedNotified = true;
    this.closeCb?.(reason);
  }
}

/**
 * Deterministic in-memory transport for unit tests.
 */
export class MockTransport implements CdpTransport {
  readonly kind: TransportKind = "mock";
  private open = true;
  private messageCb?: (rawJson: string) => void;
  private closeCb?: (reason?: string) => void;
  public readonly sentFrames: Array<{ id: number; method: string; params?: unknown; sessionId?: string }> = [];

  constructor(
    private readonly handler: (frame: {
      id: number;
      method: string;
      params?: Record<string, unknown>;
      sessionId?: string;
    }) => unknown | Promise<unknown>
  ) {}

  get isOpen(): boolean {
    return this.open;
  }

  onMessage(cb: (rawJson: string) => void): void {
    this.messageCb = cb;
  }

  onClose(cb: (reason?: string) => void): void {
    this.closeCb = cb;
  }

  send(rawJson: string): void {
    if (!this.open) throw new Error("MockTransport is closed");
    const parsed = JSON.parse(rawJson) as {
      id: number;
      method: string;
      params?: Record<string, unknown>;
      sessionId?: string;
    };
    this.sentFrames.push(parsed);

    Promise.resolve(this.handler(parsed))
      .then((result) => {
        if (!this.open) return;
        this.messageCb?.(
          JSON.stringify({
            id: parsed.id,
            sessionId: parsed.sessionId,
            result: result ?? {},
          })
        );
      })
      .catch((err: unknown) => {
        if (!this.open) return;
        const message = err instanceof Error ? err.message : String(err);
        this.messageCb?.(
          JSON.stringify({
            id: parsed.id,
            sessionId: parsed.sessionId,
            error: { code: -32000, message },
          })
        );
      });
  }

  emitEvent(method: string, params: Record<string, unknown> = {}, sessionId?: string): void {
    if (!this.open) return;
    this.messageCb?.(JSON.stringify({ method, params, sessionId }));
  }

  close(): void {
    if (!this.open) return;
    this.open = false;
    this.closeCb?.("mock closed");
  }
}
