/**
 * Forward Playwright args. pnpm keeps a leading `--`, and Playwright then
 * treats the file name as a no-op and runs the whole suite.
 */
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const cli = require.resolve("@playwright/test/cli");
const args = process.argv.slice(2).filter((arg) => arg !== "--");
const result = spawnSync(process.execPath, [cli, "test", ...args], { stdio: "inherit" });
process.exit(result.status ?? 1);
