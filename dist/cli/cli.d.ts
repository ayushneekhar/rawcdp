import type { ToolResult } from "../page/actions.ts";
interface ParsedArgs {
    command: string;
    positionals: string[];
    flags: Record<string, string | boolean>;
}
export declare function parseCliArgs(argv: string[]): ParsedArgs;
export declare function normalizeToolResult(raw: unknown): ToolResult;
export declare function runCli(argv: string[]): Promise<number>;
export {};
