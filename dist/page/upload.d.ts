import type { TabController } from "../browser/tab.ts";
import type { CdpSession } from "../cdp/client.ts";
import { type TargetSpec } from "./resolver.ts";
export declare function interceptChooser(session: CdpSession, frameId: string, click: () => Promise<unknown>, timeoutMs?: number): Promise<number>;
export declare function uploadFiles(tab: TabController, spec: TargetSpec, files: string[]): Promise<string>;
