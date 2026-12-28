/**
 * Per-asset durable generation records.
 * A restart resumes the unfinished asset and leaves completed files alone.
 */

import { readFile } from "node:fs/promises";
import path from "node:path";
import { writeTextAtomic } from "./slots.ts";

export type GenerationStatus =
  | "queued"
  | "reserved"
  | "submitted"
  | "generating"
  | "downloading"
  | "completed"
  | "needs-review"
  | "failed";

export interface GenerationRecord {
  assetId: string;
  status: GenerationStatus;
  provider: string;
  requestId: string;
  holdId: string;
  quoteUsd: number;
  inputHash: string;
  file: string;
  kind: "image" | "video";
  updatedAt: string;
}

interface GenerationFile {
  assets: GenerationRecord[];
}

export function generationFile(projectDir: string): string {
  return path.join(projectDir, ".hitchhiker", "assets", "generation.json");
}

export async function readGeneration(projectDir: string, assetId: string): Promise<GenerationRecord | undefined> {
  const assets = await readAll(projectDir);
  return assets.find((item) => item.assetId === assetId);
}

export async function saveGeneration(projectDir: string, record: GenerationRecord): Promise<void> {
  const assets = (await readAll(projectDir)).filter((item) => item.assetId !== record.assetId);
  assets.push({ ...record, updatedAt: new Date().toISOString() });
  const body: GenerationFile = { assets };
  await writeTextAtomic(generationFile(projectDir), `${JSON.stringify(body, null, 2)}\n`);
}

export async function listGenerations(projectDir: string): Promise<GenerationRecord[]> {
  return readAll(projectDir);
}

async function readAll(projectDir: string): Promise<GenerationRecord[]> {
  let text: string;
  try {
    text = await readFile(generationFile(projectDir), "utf8");
  } catch (error) {
    if (isEnoent(error)) return [];
    throw error;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("generation.json is not valid JSON.");
  }
  if (!isRecord(raw) || !Array.isArray(raw.assets)) throw new Error("generation.json needs assets.");
  const assets: GenerationRecord[] = [];
  for (const item of raw.assets) {
    const parsed = parseRecord(item);
    if (parsed !== null) assets.push(parsed);
  }
  return assets;
}

function parseRecord(value: unknown): GenerationRecord | null {
  if (!isRecord(value)) return null;
  if (typeof value.assetId !== "string" || value.assetId.trim() === "") return null;
  if (!isStatus(value.status)) return null;
  if (value.kind !== "image" && value.kind !== "video") return null;
  return {
    assetId: value.assetId,
    status: value.status,
    provider: typeof value.provider === "string" ? value.provider : "",
    requestId: typeof value.requestId === "string" ? value.requestId : "",
    holdId: typeof value.holdId === "string" ? value.holdId : "",
    quoteUsd: typeof value.quoteUsd === "number" && Number.isFinite(value.quoteUsd) ? value.quoteUsd : 0,
    inputHash: typeof value.inputHash === "string" ? value.inputHash : "",
    file: typeof value.file === "string" ? value.file : "",
    kind: value.kind,
    updatedAt: typeof value.updatedAt === "string" ? value.updatedAt : "",
  };
}

function isStatus(value: unknown): value is GenerationStatus {
  return (
    value === "queued" ||
    value === "reserved" ||
    value === "submitted" ||
    value === "generating" ||
    value === "downloading" ||
    value === "completed" ||
    value === "needs-review" ||
    value === "failed"
  );
}

function isEnoent(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
