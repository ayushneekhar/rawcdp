interface ParsedArgs {
    command: string;
    positionals: string[];
    flags: Record<string, string | boolean>;
}
export declare function parseCliArgs(argv: string[]): ParsedArgs;
export declare function runCli(argv: string[]): Promise<number>;
export {};
