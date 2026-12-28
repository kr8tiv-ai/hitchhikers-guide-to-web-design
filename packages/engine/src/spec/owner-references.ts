/**
 * Owner reference images for Imagine scene blueprints.
 * Files live under references/. Metadata records whether each picture is
 * inspiration or must appear verbatim. A project file never stores a key.
 */

import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { REFERENCE_IMAGE_EXTENSIONS, sha256File, slugify, sniffImageExtension } from "./reference-shots.ts";

export const OWNER_REFERENCES_DIR = "references";
export const OWNER_REFERENCES_INDEX = "references/index.json";

export type OwnerReferenceRole = "inspiration" | "verbatim";

export interface OwnerReference {
  id: string;
  file: string;
  role: OwnerReferenceRole;
  notes: string;
  sha256: string;
}

export interface OwnerReferenceIndex {
  version: 1;
  images: OwnerReference[];
}

export class OwnerReferenceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OwnerReferenceError";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

const ROLES: readonly OwnerReferenceRole[] = ["inspiration", "verbatim"];

export function isOwnerReferenceRole(value: string): value is OwnerReferenceRole {
  return (ROLES as readonly string[]).includes(value);
}

export function listOwnerReferences(projectDir: string): OwnerReference[] {
  return readIndex(projectDir).images.filter((row) => referenceFileExists(projectDir, row));
}

export function ownerReferenceFiles(projectDir: string, role?: OwnerReferenceRole): string[] {
  return listOwnerReferences(projectDir)
    .filter((row) => role === undefined || row.role === role)
    .map((row) => row.file);
}

/** Verbatim pictures first, then inspiration. Callers still cap at five. */
export function rankedOwnerReferenceFiles(projectDir: string): string[] {
  const rows = listOwnerReferences(projectDir);
  const verbatim = rows.filter((row) => row.role === "verbatim").map((row) => row.file);
  const inspiration = rows.filter((row) => row.role === "inspiration").map((row) => row.file);
  return [...verbatim, ...inspiration];
}

export function addOwnerReference(
  projectDir: string,
  sourcePath: string,
  role: OwnerReferenceRole,
  notes = "",
): OwnerReference {
  if (!isOwnerReferenceRole(role)) {
    throw new OwnerReferenceError("A reference is either inspiration or must appear verbatim.");
  }
  const abs = path.resolve(sourcePath);
  if (!existsSync(abs)) throw new OwnerReferenceError("That reference image could not be read.");
  const named = path.extname(abs).toLowerCase();
  if (!(REFERENCE_IMAGE_EXTENSIONS as readonly string[]).includes(named)) {
    throw new OwnerReferenceError("A reference image must be a png, jpg, or webp.");
  }
  const bytes = readFileSync(abs);
  if (bytes.byteLength === 0) throw new OwnerReferenceError("That reference image is empty.");
  const sniffed = sniffImageExtension(bytes);
  if (sniffed === null) throw new OwnerReferenceError("A reference image must be a png, jpg, or webp.");
  const ext = sniffed;
  const id = uniqueId(projectDir, path.basename(abs, named));
  const rel = `${OWNER_REFERENCES_DIR}/${id}${ext}`;
  const dest = absFromRel(projectDir, rel);
  mkdirSync(path.dirname(dest), { recursive: true });
  copyFileSync(abs, dest);
  const row: OwnerReference = {
    id,
    file: rel,
    role,
    notes: notes.trim(),
    sha256: sha256File(dest),
  };
  const index = readIndex(projectDir);
  index.images = [...index.images.filter((item) => item.id !== id), row];
  writeIndex(projectDir, index);
  return row;
}

export function addOwnerReferenceBytes(
  projectDir: string,
  filename: string,
  bytes: Uint8Array,
  role: OwnerReferenceRole,
  notes = "",
): OwnerReference {
  if (!isOwnerReferenceRole(role)) {
    throw new OwnerReferenceError("A reference is either inspiration or must appear verbatim.");
  }
  const named = path.extname(filename).toLowerCase();
  if (!(REFERENCE_IMAGE_EXTENSIONS as readonly string[]).includes(named)) {
    throw new OwnerReferenceError("A reference image must be a png, jpg, or webp.");
  }
  if (bytes.byteLength === 0) throw new OwnerReferenceError("That reference image is empty.");
  const sniffed = sniffImageExtension(bytes);
  if (sniffed === null) throw new OwnerReferenceError("A reference image must be a png, jpg, or webp.");
  const ext = sniffed;
  mkdirSync(path.join(projectDir, OWNER_REFERENCES_DIR), { recursive: true });
  const id = uniqueId(projectDir, path.basename(filename, named));
  const rel = `${OWNER_REFERENCES_DIR}/${id}${ext}`;
  const dest = absFromRel(projectDir, rel);
  writeFileSync(dest, bytes);
  const row: OwnerReference = {
    id,
    file: rel,
    role,
    notes: notes.trim(),
    sha256: sha256File(dest),
  };
  const index = readIndex(projectDir);
  index.images = [...index.images.filter((item) => item.id !== id), row];
  writeIndex(projectDir, index);
  return row;
}

export function updateOwnerReference(
  projectDir: string,
  id: string,
  patch: { role?: OwnerReferenceRole; notes?: string },
): OwnerReference {
  const index = readIndex(projectDir);
  const row = index.images.find((item) => item.id === id);
  if (row === undefined) throw new OwnerReferenceError("That reference is not in this project.");
  if (patch.role !== undefined) {
    if (!isOwnerReferenceRole(patch.role)) {
      throw new OwnerReferenceError("A reference is either inspiration or must appear verbatim.");
    }
    row.role = patch.role;
  }
  if (patch.notes !== undefined) row.notes = patch.notes.trim();
  writeIndex(projectDir, index);
  return row;
}

export function removeOwnerReference(projectDir: string, id: string): void {
  const index = readIndex(projectDir);
  const next = index.images.filter((item) => item.id !== id);
  if (next.length === index.images.length) {
    throw new OwnerReferenceError("That reference is not in this project.");
  }
  index.images = next;
  writeIndex(projectDir, index);
}

function readIndex(projectDir: string): OwnerReferenceIndex {
  const file = path.join(projectDir, OWNER_REFERENCES_INDEX);
  if (!existsSync(file)) return { version: 1, images: [] };
  try {
    const raw: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (!isRecord(raw) || raw.version !== 1 || !Array.isArray(raw.images)) {
      return { version: 1, images: [] };
    }
    const images: OwnerReference[] = [];
    for (const item of raw.images) {
      const row = parseRow(item);
      if (row !== null) images.push(row);
    }
    return { version: 1, images };
  } catch {
    return { version: 1, images: [] };
  }
}

function writeIndex(projectDir: string, index: OwnerReferenceIndex): void {
  mkdirSync(path.join(projectDir, OWNER_REFERENCES_DIR), { recursive: true });
  writeFileSync(
    path.join(projectDir, OWNER_REFERENCES_INDEX),
    `${JSON.stringify({ version: 1, images: index.images }, null, 2)}\n`,
    "utf8",
  );
}

function parseRow(value: unknown): OwnerReference | null {
  if (!isRecord(value)) return null;
  if (typeof value.id !== "string" || value.id.trim() === "") return null;
  if (typeof value.file !== "string" || !value.file.startsWith(`${OWNER_REFERENCES_DIR}/`)) return null;
  if (typeof value.role !== "string" || !isOwnerReferenceRole(value.role)) return null;
  const notes = typeof value.notes === "string" ? value.notes : "";
  const sha256 = typeof value.sha256 === "string" ? value.sha256 : "";
  return { id: value.id, file: value.file, role: value.role, notes, sha256 };
}

function uniqueId(projectDir: string, raw: string): string {
  const base = slugify(raw) || "reference";
  const taken = new Set(readIndex(projectDir).images.map((row) => row.id));
  if (!taken.has(base)) return base;
  for (let n = 2; n < 1000; n += 1) {
    const next = `${base}-${n}`;
    if (!taken.has(next)) return next;
  }
  throw new OwnerReferenceError("Too many reference images share that name.");
}

function referenceFileExists(projectDir: string, row: OwnerReference): boolean {
  const abs = absFromRel(projectDir, row.file);
  if (!existsSync(abs)) return false;
  if (row.sha256 === "") return true;
  try {
    return sha256File(abs) === row.sha256;
  } catch {
    return false;
  }
}

function absFromRel(projectDir: string, rel: string): string {
  return path.join(projectDir, ...rel.split("/"));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
