/**
 * Accepted Imagine jobs. The remote id is saved before polling so a restart
 * can finish the same submission. The signed-in CLI path does not write this.
 */

import { readFile } from "node:fs/promises";
import path from "node:path";
import { writeTextAtomic } from "./slots.ts";

export interface ImagineJobRecord {
  renderKey: string;
  provider: string;
  remoteId: string;
  holdId: string;
  kind: "image" | "video";
  quoteUsd: number;
}

interface JobFile {
  jobs: ImagineJobRecord[];
}

export function jobsFile(projectDir: string): string {
  return path.join(projectDir, ".hitchhiker", "assets", "jobs.json");
}

export async function readJob(projectDir: string, renderKey: string): Promise<ImagineJobRecord | undefined> {
  const jobs = await readJobs(projectDir);
  return jobs.find((job) => job.renderKey === renderKey);
}

export async function saveJob(projectDir: string, job: ImagineJobRecord): Promise<void> {
  const jobs = (await readJobs(projectDir)).filter((item) => item.renderKey !== job.renderKey);
  jobs.push(job);
  const body: JobFile = { jobs };
  await writeTextAtomic(jobsFile(projectDir), `${JSON.stringify(body, null, 2)}\n`);
}

export async function clearJob(projectDir: string, renderKey: string): Promise<void> {
  const jobs = (await readJobs(projectDir)).filter((item) => item.renderKey !== renderKey);
  const body: JobFile = { jobs };
  await writeTextAtomic(jobsFile(projectDir), `${JSON.stringify(body, null, 2)}\n`);
}

async function readJobs(projectDir: string): Promise<ImagineJobRecord[]> {
  let text: string;
  try {
    text = await readFile(jobsFile(projectDir), "utf8");
  } catch (error) {
    if (isEnoent(error)) return [];
    throw error;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("jobs.json is not valid JSON.");
  }
  if (!isRecord(raw) || !Array.isArray(raw.jobs)) throw new Error("jobs.json needs jobs.");
  const jobs: ImagineJobRecord[] = [];
  for (const item of raw.jobs) {
    if (!isRecord(item)) throw new Error("jobs.json has a bad job.");
    if (
      typeof item.renderKey !== "string" ||
      typeof item.provider !== "string" ||
      typeof item.remoteId !== "string" ||
      typeof item.holdId !== "string" ||
      (item.kind !== "image" && item.kind !== "video")
    ) {
      throw new Error("jobs.json has a bad job.");
    }
    const quoteUsd = typeof item.quoteUsd === "number" && Number.isFinite(item.quoteUsd) ? item.quoteUsd : 0;
    jobs.push({
      renderKey: item.renderKey,
      provider: item.provider,
      remoteId: item.remoteId,
      holdId: item.holdId,
      kind: item.kind,
      quoteUsd,
    });
  }
  return jobs;
}

function isEnoent(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
