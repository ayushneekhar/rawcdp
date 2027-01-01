#!/usr/bin/env node
import { runCli } from "./cli/cli.ts";

function flushAndExit(code: number): void {
  process.exitCode = code;
  const finish = () => process.exit(code);
  const timer = setTimeout(finish, 250);
  timer.unref();
  process.stdout.write("", () => {
    process.stderr.write("", finish);
  });
}

runCli(process.argv.slice(2))
  .then((code) => {
    if (code !== 0) flushAndExit(code);
  })
  .catch((err: unknown) => {
    process.stderr.write(`Fatal: ${err instanceof Error ? err.message : String(err)}\n`);
    flushAndExit(1);
  });
