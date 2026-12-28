/**
 * Serialized paid-Imagine budget.
 * The cap check and the hold happen together. The network call stays outside.
 * Confirmed spend and estimated holds stay separate.
 * A zero imagineBudgetUsd rejects every paid reservation.
 * The signed-in CLI path does not call this.
 */

import { mkdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { loadConfig } from "@hitchhiker/engine";
import { CapExceeded, microsToUsd, usdToMicros } from "./prices.ts";
import type { SpendEntry, SpendLedger } from "./imagine-run.ts";
import { writeTextAtomic } from "./slots.ts";

export type HoldStatus = "held" | "unknown" | "settled";

export interface SpendHold {
  id: string;
  quoteUsd: number;
  status: HoldStatus;
  at: string;
  settledUsd?: number;
}

export interface PaidLedger extends SpendLedger {
  heldUsd: number;
  holds: SpendHold[];
}

export interface ReserveResult {
  fresh: boolean;
  hold: SpendHold;
}

interface StoredLedger {
  version: 2;
  spentUsd: number;
  heldUsd: number;
  entries: SpendEntry[];
  holds: SpendHold[];
}

const HOLD_ID = /^[A-Za-z0-9][A-Za-z0-9:_-]{0,119}$/;

function spendPath(projectDir: string): string {
  return path.join(projectDir, ".hitchhiker", "assets", "spend.json");
}
const LOCK_WAIT_MS = 10_000;
const tails = new Map<string, Promise<void>>();

export async function readPaidLedger(projectDir: string): Promise<PaidLedger> {
  return withSpendLock(projectDir, async () => loadLedger(projectDir));
}

/**
 * Hold the quoted upper bound. A repeated id with the same quote returns the
 * existing hold and fresh false. Only a fresh hold may POST.
 */
export async function reservePaid(projectDir: string, id: string, quoteUsd: number): Promise<ReserveResult> {
  const holdId = readHoldId(id);
  const quoteMicros = usdToMicros(quoteUsd);
  if (quoteMicros <= 0) throw new Error("A paid reservation needs a quote above zero.");
  return withSpendLock(projectDir, async () => {
    const ledger = await loadLedger(projectDir);
    const existing = ledger.holds.find((hold) => hold.id === holdId);
    if (existing !== undefined) {
      if (usdToMicros(existing.quoteUsd) !== quoteMicros) {
        throw new Error("That Imagine submission id already holds a different quote.");
      }
      return { fresh: false, hold: existing };
    }
    const budgetMicros = usdToMicros(loadConfig(projectDir).imagineBudgetUsd);
    const spentMicros = usdToMicros(ledger.spentUsd);
    const heldMicros = usdToMicros(ledger.heldUsd);
    const remaining = Math.max(0, budgetMicros - spentMicros - heldMicros);
    if (budgetMicros === 0 || quoteMicros > remaining) {
      throw new CapExceeded(microsToUsd(quoteMicros), microsToUsd(remaining), []);
    }
    const hold: SpendHold = {
      id: holdId,
      quoteUsd: microsToUsd(quoteMicros),
      status: "held",
      at: new Date().toISOString(),
    };
    ledger.holds.push(hold);
    ledger.heldUsd = microsToUsd(heldMicros + quoteMicros);
    await saveLedger(projectDir, ledger);
    return { fresh: true, hold };
  });
}

/** Move a hold into confirmed spend once. Unused hold is released. */
export async function settlePaid(
  projectDir: string,
  id: string,
  actualUsd: number,
  entry: SpendEntry,
): Promise<PaidLedger> {
  const holdId = readHoldId(id);
  const actualMicros = usdToMicros(actualUsd);
  return withSpendLock(projectDir, async () => {
    const ledger = await loadLedger(projectDir);
    const hold = ledger.holds.find((item) => item.id === holdId);
    if (hold === undefined) throw new Error("That Imagine hold is not on the ledger.");
    if (hold.status === "settled") return ledger;
    if (entry.jobId !== undefined && ledger.entries.some((item) => item.slot === entry.slot && item.jobId === entry.jobId)) {
      releaseHold(ledger, hold, actualMicros);
      await saveLedger(projectDir, ledger);
      return ledger;
    }
    const spentMicros = usdToMicros(ledger.spentUsd) + actualMicros;
    ledger.spentUsd = microsToUsd(spentMicros);
    ledger.entries.push(entry);
    releaseHold(ledger, hold, actualMicros);
    await saveLedger(projectDir, ledger);
    return ledger;
  });
}

/** Acceptance is unknown. Keep the hold visible for reconciliation. */
export async function markPaidUnknown(projectDir: string, id: string): Promise<void> {
  const holdId = readHoldId(id);
  await withSpendLock(projectDir, async () => {
    const ledger = await loadLedger(projectDir);
    const hold = ledger.holds.find((item) => item.id === holdId);
    if (hold === undefined || hold.status === "settled") return;
    hold.status = "unknown";
    await saveLedger(projectDir, ledger);
  });
}

export async function withSpendLock<T>(projectDir: string, fn: () => Promise<T>): Promise<T> {
  const key = path.resolve(spendPath(projectDir));
  const previous = tails.get(key) ?? Promise.resolve();
  let releaseWait: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    releaseWait = resolve;
  });
  const tail = previous.then(() => gate);
  tails.set(key, tail);
  await previous;
  const lockPath = `${spendPath(projectDir)}.lock`;
  try {
    await mkdir(path.dirname(lockPath), { recursive: true });
    const started = Date.now();
    for (;;) {
      try {
        await mkdir(lockPath);
        break;
      } catch (error) {
        if (!isExist(error)) throw error;
        if (Date.now() - started > LOCK_WAIT_MS) throw new Error("Imagine spend lock timed out.");
        await sleep(15);
      }
    }
    try {
      return await fn();
    } finally {
      await rm(lockPath, { recursive: true, force: true });
    }
  } finally {
    releaseWait();
    if (tails.get(key) === tail) tails.delete(key);
  }
}

export async function loadLedger(projectDir: string): Promise<PaidLedger> {
  let text: string;
  try {
    text = await readFile(spendPath(projectDir), "utf8");
  } catch (error) {
    if (isEnoent(error)) return emptyLedger();
    throw error;
  }
  return parseLedger(text);
}

export async function saveLedger(projectDir: string, ledger: PaidLedger): Promise<void> {
  const body: StoredLedger = {
    version: 2,
    spentUsd: ledger.spentUsd,
    heldUsd: ledger.heldUsd,
    entries: ledger.entries,
    holds: ledger.holds,
  };
  await writeTextAtomic(spendPath(projectDir), `${JSON.stringify(body, null, 2)}\n`);
}

function parseLedger(text: string): PaidLedger {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("spend.json is not valid JSON.");
  }
  if (!isRecord(raw) || typeof raw.spentUsd !== "number" || !Array.isArray(raw.entries)) {
    throw new Error("spend.json needs spentUsd and entries.");
  }
  const entries = readEntries(raw.entries);
  if (raw.version === 2) {
    const holds = readHolds(raw.holds);
    const spentUsd = microsToUsd(usdToMicros(raw.spentUsd));
    const heldUsd = microsToUsd(holds.filter((hold) => hold.status !== "settled").reduce((sum, hold) => sum + usdToMicros(hold.quoteUsd), 0));
    return { spentUsd, heldUsd, entries, holds };
  }
  // Old ledgers stored confirmed spend only. Count those entries once.
  const summed = entries.reduce((sum, item) => sum + usdToMicros(item.usd), 0);
  const spentMicros = Math.max(usdToMicros(raw.spentUsd), summed);
  return { spentUsd: microsToUsd(spentMicros), heldUsd: 0, entries, holds: [] };
}

function readEntries(raw: unknown[]): SpendEntry[] {
  const entries: SpendEntry[] = [];
  for (const item of raw) {
    if (!isRecord(item) || typeof item.slot !== "string" || typeof item.usd !== "number" || typeof item.at !== "string") {
      throw new Error("spend.json has a bad entry.");
    }
    if (!Number.isFinite(item.usd) || item.usd < 0) throw new Error("spend.json has a bad entry.");
    const entry: SpendEntry = { slot: item.slot, usd: microsToUsd(usdToMicros(item.usd)), at: item.at };
    if (item.jobId !== undefined) {
      if (typeof item.jobId !== "string") throw new Error("spend.json has a bad entry.");
      entry.jobId = item.jobId;
    }
    entries.push(entry);
  }
  return entries;
}

function readHolds(raw: unknown): SpendHold[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) throw new Error("spend.json has a bad hold.");
  const holds: SpendHold[] = [];
  for (const item of raw) {
    if (!isRecord(item) || typeof item.id !== "string" || typeof item.quoteUsd !== "number" || typeof item.at !== "string") {
      throw new Error("spend.json has a bad hold.");
    }
    if (item.status !== "held" && item.status !== "unknown" && item.status !== "settled") {
      throw new Error("spend.json has a bad hold.");
    }
    const hold: SpendHold = {
      id: readHoldId(item.id),
      quoteUsd: microsToUsd(usdToMicros(item.quoteUsd)),
      status: item.status,
      at: item.at,
    };
    if (item.settledUsd !== undefined) {
      if (typeof item.settledUsd !== "number") throw new Error("spend.json has a bad hold.");
      hold.settledUsd = microsToUsd(usdToMicros(item.settledUsd));
    }
    holds.push(hold);
  }
  return holds;
}

function releaseHold(ledger: PaidLedger, hold: SpendHold, actualMicros: number): void {
  hold.status = "settled";
  hold.settledUsd = microsToUsd(actualMicros);
  const open = ledger.holds.filter((item) => item.status !== "settled");
  ledger.heldUsd = microsToUsd(open.reduce((sum, item) => sum + usdToMicros(item.quoteUsd), 0));
}

function emptyLedger(): PaidLedger {
  return { spentUsd: 0, heldUsd: 0, entries: [], holds: [] };
}

function readHoldId(id: string): string {
  if (!HOLD_ID.test(id)) throw new Error("Imagine submission id is not usable.");
  return id;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function isEnoent(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}

function isExist(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "EEXIST";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
