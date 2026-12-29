import { copyFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

/** The interview tree that shipped before Spec 040. Legacy walks still use it. */
export const LEGACY_TREE_FILE = path.join(here, "fixtures", "legacy-tree.yaml");

/** Put the legacy tree in a project so openInterview keeps the older question ids. */
export function installLegacyTree(projectDir: string): void {
  const dir = path.join(projectDir, "interview");
  mkdirSync(dir, { recursive: true });
  copyFileSync(LEGACY_TREE_FILE, path.join(dir, "tree.yaml"));
}
