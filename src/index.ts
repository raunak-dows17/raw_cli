#!/usr/bin/env node
import { runCli } from "./presentation/cli/index.js";

runCli(process.argv).catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`raw: ${message}`);
  process.exitCode = 1;
});
