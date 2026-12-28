/**
 * Per-asset durable generation records.
 * A restart resumes the unfinished asset and leaves completed files alone.
 */

import { existsSync, mkdirSync, readFileSync, statSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { writeTextAtomic } from "./slots.ts";

export const GENERATION_STALE_MS = 120_000;
const LOCK_HEARTBEAT_MS = 30_000;
const FILE_LOCK_WAIT_MS = 10_000;
const IN_PROGRESS: readonly GenerationStatus[] = ["queued", "reserved", "submitted", "generating", "downloading"];
const MAY_HAVE_SENT: readonly GenerationStatus[] = ["submitted", "generating", "downloading"];
const liveLocks = new Map<string, string>();
const fileLockTails = new Map<string, Promise<void>>();

export type GenerationStatus =
  | "queued"
  | "reserved"
  | "submitted"
  | "generating"
  | "downloading"
  | "completed"
  | "needs-review"
  | "failed";

export class GenerationLockError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GenerationLockError";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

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
  /** One durable id per user intent. Retries reuse it. */
  submissionId?: string;
  /** Ordered inputs, prompt, provider, model, type, settings, motion, identity, variant. */
  fingerprint?: string;
  /** SHA-256 of the published bytes. */
  digest?: string;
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
  await withGenerationFileLock(projectDir, async () => {
    const assets = (await readAll(projectDir)).filter((item) => item.assetId !== record.assetId);
    assets.push(normalizeRecord({ ...record, updatedAt: new Date().toISOString() }));
    const body: GenerationFile = { assets };
    await writeTextAtomic(generationFile(projectDir), `${JSON.stringify(body, null, 2)}\n`);
  });
}

export async function listGenerations(projectDir: string): Promise<GenerationRecord[]> {
  return readAll(projectDir);
}

export function drawLockFile(projectDir: string, key: string): string {
  // Colons are legal in asset ids (`seam:hero:path`) but not in Windows file names.
  const safe = key.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 120) || "draw";
  return path.join(projectDir, ".hitchhiker", "assets", "locks", `${safe}.lock`);
}

export async function acquireDrawLock(projectDir: string, key: string, now = Date.now()): Promise<void> {
  const memKey = `${projectDir}::${key}`;
  if (liveLocks.has(memKey)) {
    throw new GenerationLockError("That draw is already in progress.");
  }
  const file = drawLockFile(projectDir, key);
  mkdirSync(path.dirname(file), { recursive: true });
  const token = `${process.pid}:${now}:${Math.random().toString(16).slice(2)}`;
  try {
    writeFileSync(file, `${token}\n`, { flag: "wx" });
  } catch (error) {
    if (!isExist(error)) throw error;
    if (!lockIsStale(file, now)) {
      throw new GenerationLockError("That draw is already in progress.");
    }
    try {
      unlinkSync(file);
    } catch {
      throw new GenerationLockError("That draw is already in progress.");
    }
    writeFileSync(file, `${token}\n`, { flag: "wx" });
  }
  liveLocks.set(memKey, token);
}

export async function releaseDrawLock(projectDir: string, key: string): Promise<void> {
  const memKey = `${projectDir}::${key}`;
  const token = liveLocks.get(memKey);
  liveLocks.delete(memKey);
  const file = drawLockFile(projectDir, key);
  if (!existsSync(file)) return;
  try {
    const held = readFileSync(file, "utf8").trim();
    if (token === undefined || held === token) unlinkSync(file);
  } catch {
    // A missing lock is already released.
  }
}

export async function withDrawLock<T>(projectDir: string, key: string, run: () => Promise<T>): Promise<T> {
  await acquireDrawLock(projectDir, key);
  const file = drawLockFile(projectDir, key);
  const beat = setInterval(() => {
    try {
      const now = new Date();
      utimesSync(file, now, now);
    } catch {
      // The lock file can disappear if another process recovered a dead owner.
    }
  }, LOCK_HEARTBEAT_MS);
  beat.unref();
  try {
    return await run();
  } finally {
    clearInterval(beat);
    await releaseDrawLock(projectDir, key);
  }
}

/**
 * Recover interrupted jobs after a restart.
 * Completed files and approved assets stay put. A stale in-progress
 * record with a request id stays resumable. A record that may already
 * have been sent with no saved id is marked needs-review and is not resent.
 * Queued or reserved work that never left the machine can retry.
 */
export async function recoverInterruptedJobs(
  projectDir: string,
  now = Date.now(),
): Promise<GenerationRecord[]> {
  const assets = await readAll(projectDir);
  const recovered: GenerationRecord[] = [];
  for (const record of assets) {
    if (!IN_PROGRESS.includes(record.status)) continue;
    const locked = drawIsLocked(projectDir, record.assetId, now);
    if (locked) continue;
    if (record.requestId.trim() !== "") {
      recovered.push(record);
      continue;
    }
    const next: GenerationRecord = {
      ...record,
      status: MAY_HAVE_SENT.includes(record.status) ? "needs-review" : "failed",
      updatedAt: new Date(now).toISOString(),
    };
    await saveGeneration(projectDir, next);
    recovered.push(next);
  }
  return recovered;
}

export async function withGenerationFileLock<T>(projectDir: string, run: () => Promise<T>): Promise<T> {
  const key = path.resolve(generationFile(projectDir));
  const previous = fileLockTails.get(key) ?? Promise.resolve();
  let releaseWait: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    releaseWait = resolve;
  });
  const tail = previous.then(() => gate, () => gate);
  fileLockTails.set(key, tail);
  await previous;
  const lockPath = `${generationFile(projectDir)}.lock`;
  try {
    await mkdir(path.dirname(lockPath), { recursive: true });
    const started = Date.now();
    for (;;) {
      try {
        await mkdir(lockPath);
        await writeFile(path.join(lockPath, "owner"), `${process.pid}\n`);
        break;
      } catch (error) {
        if (!isExist(error)) throw error;
        if (generationFileLockIsStale(lockPath)) {
          await rm(lockPath, { recursive: true, force: true });
          continue;
        }
        if (Date.now() - started > FILE_LOCK_WAIT_MS) throw new Error("generation.json lock timed out.");
        await sleep(15);
      }
    }
    try {
      return await run();
    } finally {
      await rm(lockPath, { recursive: true, force: true });
    }
  } finally {
    releaseWait();
    if (fileLockTails.get(key) === tail) fileLockTails.delete(key);
  }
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
    submissionId: typeof value.submissionId === "string" ? value.submissionId : "",
    fingerprint: typeof value.fingerprint === "string" ? value.fingerprint : "",
    digest: typeof value.digest === "string" ? value.digest : "",
  };
}

function normalizeRecord(record: GenerationRecord): GenerationRecord {
  return {
    ...record,
    submissionId: record.submissionId ?? "",
    fingerprint: record.fingerprint ?? "",
    digest: record.digest ?? "",
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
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

function isExist(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "EEXIST";
}

function drawIsLocked(projectDir: string, assetId: string, now: number): boolean {
  const keys = [assetId];
  const scene = /^scene:([^:]+):\d+$/.exec(assetId);
  if (scene?.[1] !== undefined) keys.push(`scene:${scene[1]}`);
  const tweak = /^tweak:([^:]+)$/.exec(assetId);
  if (tweak?.[1] !== undefined) keys.push(`scene:${tweak[1]}`);
  const seam = /^seam:([^:]+):([^:]+):\d+$/.exec(assetId);
  if (seam?.[1] !== undefined && seam[2] !== undefined) keys.push(`seam:${seam[1]}:${seam[2]}`);
  return keys.some((key) => {
    const file = drawLockFile(projectDir, key);
    return existsSync(file) && !lockIsStale(file, now);
  });
}

function generationFileLockIsStale(lockPath: string): boolean {
  try {
    const owner = readFileSync(path.join(lockPath, "owner"), "utf8").trim();
    const pid = Number(owner);
    if (Number.isInteger(pid) && pid > 0) return !pidIsAlive(pid);
  } catch {
    // A lock with no owner pid is stale once the wait window has passed.
  }
  try {
    return Date.now() - statSync(lockPath).mtimeMs >= FILE_LOCK_WAIT_MS;
  } catch {
    return true;
  }
}

function lockIsStale(file: string, now: number): boolean {
  try {
    const token = readFileSync(file, "utf8").trim();
    const pid = Number(token.split(":")[0]);
    if (Number.isInteger(pid) && pid > 0) {
      // A live owner keeps the lock even after GENERATION_STALE_MS.
      // Image and video polls can run for up to ten minutes.
      return !pidIsAlive(pid);
    }
    const age = now - statSync(file).mtimeMs;
    return age >= GENERATION_STALE_MS;
  } catch {
    return true;
  }
}

function pidIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return typeof error === "object" && error !== null && "code" in error && error.code === "EPERM";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
