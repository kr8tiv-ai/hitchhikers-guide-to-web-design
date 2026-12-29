/**
 * Copy the repo MIT LICENSE and README into the CLI package for npm pack.
 * npm looks beside packages/cli/package.json, not at the repo root.
 * postpack removes the copies so the git tree stays unchanged.
 */
import { copyFileSync, existsSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const cliRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)));
const repoRoot = path.resolve(cliRoot, "..", "..");
const PACK_DOCS = ["LICENSE", "README.md"];

export function copyPackDocs() {
  for (const name of PACK_DOCS) {
    const from = path.join(repoRoot, name);
    if (!existsSync(from)) throw new Error(`Missing ${name} at the repo root`);
    copyFileSync(from, path.join(cliRoot, name));
  }
}

export function removePackDocs() {
  for (const name of PACK_DOCS) {
    rmSync(path.join(cliRoot, name), { force: true });
  }
}
