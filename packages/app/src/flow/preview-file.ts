/**
 * Real gallery preview files. Cards never fall back to an abstract tile.
 */

import { existsSync } from "node:fs";
import path from "node:path";
import { packagedPackage } from "@hitchhiker/engine";

export function previewIdOf(entry: { id?: string; name: string }): string {
  if (entry.id !== undefined && entry.id.trim() !== "") return entry.id.trim();
  return entry.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "site";
}

export function galleryPreviewFile(id: string, projectDir?: string): string | null {
  const safe = id.replace(/[^a-z0-9-]/gi, "");
  if (safe === "") return null;
  const candidates: string[] = [];
  const fromEnv = process.env.HH_GALLERY_PREVIEWS;
  if (fromEnv !== undefined && fromEnv.trim() !== "") candidates.push(path.join(fromEnv, `${safe}.jpg`));
  const pack = process.env.HH_GALLERY_FILE;
  if (pack !== undefined && pack.trim() !== "") candidates.push(path.join(path.dirname(pack), "previews", `${safe}.jpg`));
  if (projectDir !== undefined) candidates.push(path.join(projectDir, ".hitchhiker", "gallery-previews", `${safe}.jpg`));
  candidates.push(path.join(packagedPackage("knowledge"), "galleries", "previews", `${safe}.jpg`));
  for (const file of candidates) {
    if (existsSync(file)) return file;
  }
  return null;
}

export function galleryPreviewHref(id: string): string {
  return `/gallery-preview/${encodeURIComponent(id)}.jpg`;
}
