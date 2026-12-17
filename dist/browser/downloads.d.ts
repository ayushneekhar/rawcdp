import type { CdpClient } from "../cdp/client.ts";
export interface DownloadRecord {
    guid: string;
    url: string;
    suggestedFilename: string;
    state: "inProgress" | "completed" | "canceled";
    receivedBytes: number;
    totalBytes: number;
    path?: string;
    sizeBytes?: number;
    sha256?: string;
    startedAt: number;
    completedAt?: number;
}
/**
 * Strip path traversal / separators / control chars from browser-suggested filenames.
 */
export declare function sanitizeFilename(raw: string): string;
export declare class DownloadManager {
    private readonly records;
    private readonly waiters;
    private readonly unsubs;
    private readonly downloadDir;
    constructor(downloadDir: string);
    get dir(): string;
    get hasActiveDownloads(): boolean;
    list(): DownloadRecord[];
    completedSince(sinceMs: number): DownloadRecord[];
    attach(client: CdpClient): Promise<void>;
    detach(): void;
    waitForDownload(opts?: {
        filenamePattern?: string;
        timeoutMs?: number;
        sinceMs?: number;
    }): Promise<DownloadRecord>;
    private finalizeFile;
    private notifyWaiters;
    private trimHistory;
}
