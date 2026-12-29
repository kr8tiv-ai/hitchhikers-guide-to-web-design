/**
 * Shared cache checks for Imagine draws and the generation planner.
 * A completed file is reusable only when its fingerprint still matches.
 */

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { paidApiOptedIn, sniffImageExtension } from "@hitchhiker/engine";
import type { GenerationRecord } from "./generation-state.ts";
import { readMediaSettings } from "./section-generate.ts";

export function generationFingerprint(inputHash: string, provider: string, kind: "image" | "video"): string {
  return createHash("sha256").update(`${inputHash}\0${provider}\0${kind}`).digest("hex");
}

export function planningProviderName(projectDir: string): string {
  if (paidApiOptedIn(projectDir)) return "api";
  return readMediaSettings(projectDir).browser ? "browser" : "grok-cli";
}

export function sameIntent(
  saved: GenerationRecord | undefined,
  fingerprint: string,
  inputHash: string,
  provider: string,
  kind: "image" | "video",
): boolean {
  if (saved === undefined) return false;
  if (saved.status === "completed" || saved.status === "needs-review") return false;
  return recordMatches(saved, fingerprint, inputHash, provider, kind);
}

export function recordMatches(
  saved: GenerationRecord | undefined,
  fingerprint: string,
  inputHash: string,
  provider: string,
  kind: "image" | "video",
): boolean {
  if (saved === undefined) return false;
  if (saved.kind !== kind) return false;
  if (saved.provider !== "" && saved.provider !== provider) return false;
  const savedPrint = (saved.fingerprint ?? "") !== "" ? (saved.fingerprint ?? "") : saved.inputHash;
  if (savedPrint === "") return false;
  return savedPrint === fingerprint || ((saved.fingerprint ?? "") === "" && saved.inputHash === inputHash);
}

export function cacheRecordAllowsReuse(
  saved: GenerationRecord | undefined,
  fingerprint: string,
  provider: string,
): boolean {
  if (saved === undefined) return true;
  if (saved.provider !== "" && saved.provider !== provider) return false;
  if (saved.status === "completed") {
    const savedPrint = (saved.fingerprint ?? "") !== "" ? (saved.fingerprint ?? "") : saved.inputHash;
    if (savedPrint === "") return false;
    if ((saved.fingerprint ?? "") !== "" && saved.fingerprint !== fingerprint) return false;
  }
  return true;
}

export function canReuseSlot(
  projectDir: string,
  saved: GenerationRecord | undefined,
  rel: string,
  inputHash: string,
  fingerprint: string,
  provider: string,
  kind: "image" | "video",
  cacheOk: boolean,
): boolean {
  if (verifiedFinished(projectDir, saved, rel, inputHash, fingerprint, provider, kind)) return true;
  if (saved !== undefined) return false;
  return cacheOk && verifiedCacheFile(projectDir, rel, kind);
}

export function verifiedCacheFile(projectDir: string, rel: string, kind: "image" | "video"): boolean {
  const abs = absFromRel(projectDir, rel);
  if (!existsSync(abs)) return false;
  const bytes = readFileSync(abs);
  if (bytes.byteLength === 0) return false;
  if (kind === "image" && sniffImageExtension(bytes) === null) return false;
  return true;
}

export function verifiedFinished(
  projectDir: string,
  saved: GenerationRecord | undefined,
  rel: string,
  inputHash: string,
  fingerprint: string,
  provider: string,
  kind: "image" | "video",
): boolean {
  if (saved === undefined || saved.status !== "completed") return false;
  if (!recordMatches(saved, fingerprint, inputHash, provider, kind)) return false;
  const file = saved.file !== "" ? saved.file : rel;
  const abs = absFromRel(projectDir, file);
  if (!existsSync(abs)) return false;
  const bytes = readFileSync(abs);
  if (bytes.byteLength === 0) return false;
  if (kind === "image" && sniffImageExtension(bytes) === null) return false;
  const digest = createHash("sha256").update(bytes).digest("hex");
  if ((saved.digest ?? "") !== "" && saved.digest !== digest) return false;
  return true;
}

export function absFromRel(projectDir: string, rel: string): string {
  return path.join(projectDir, ...rel.split("/"));
}
