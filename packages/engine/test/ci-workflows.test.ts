import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

const workflowDir = path.join(repoRoot, ".github", "workflows");

export type YamlScalar = string | number | boolean | null;
export type YamlValue = YamlScalar | YamlValue[] | YamlMap;
export interface YamlMap {
  [key: string]: YamlValue;
}

interface WorkflowJob {
  "runs-on": string | string[];
  steps: unknown[];
}

const SHA = /^[0-9a-f]{40}$/;
const USES_REF = /^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/;

export function readWorkflow(filePath: string): {
  name: string;
  jobs: Record<string, WorkflowJob>;
} {
  const doc = parseYaml(readFileSync(filePath, "utf8"));
  const name = doc.name;
  if (typeof name !== "string" || name.length === 0) {
    throw new Error(`${filePath}: workflow name is missing`);
  }
  const jobsRaw = doc.jobs;
  if (!isMap(jobsRaw)) {
    throw new Error(`${filePath}: jobs mapping is missing`);
  }
  const jobs: Record<string, WorkflowJob> = {};
  for (const [id, job] of Object.entries(jobsRaw)) {
    if (!isMap(job)) {
      throw new Error(`${filePath}: job ${id} is not a mapping`);
    }
    const runsOn = job["runs-on"];
    if (typeof runsOn !== "string" && !isStringArray(runsOn)) {
      throw new Error(`${filePath}: job ${id} has no runs-on`);
    }
    const steps = job.steps;
    if (!Array.isArray(steps)) {
      throw new Error(`${filePath}: job ${id} has no steps`);
    }
    jobs[id] = { "runs-on": runsOn, steps };
  }
  return { name, jobs };
}

test("unit workflow covers Ubuntu and Windows and replays cassettes", () => {
  const filePath = path.join(workflowDir, "ci.yml");
  const raw = readFileSync(filePath, "utf8");
  const doc = parseYaml(raw);
  const workflow = readWorkflow(filePath);

  assert.equal(workflow.name, "CI");
  assert.deepEqual(triggerNames(doc), ["pull_request", "push", "schedule", "workflow_dispatch"]);
  assertScheduleCron(doc, "0 6 * * *");
  assertContentsRead(doc);
  assertConcurrency(doc);
  assert.deepEqual(Object.keys(workflow.jobs), [
    "ubuntu-lint",
    "ubuntu-unit",
    "ubuntu-pack",
    "ubuntu",
    "windows-lint",
    "windows-unit",
    "windows-pack",
    "windows",
    "macos",
  ]);

  assertOsPipeline(doc, workflow, "ubuntu", "ubuntu-latest", false);
  assertOsPipeline(doc, workflow, "windows", "windows-latest", true);

  const macos = workflow.jobs.macos;
  assert.ok(macos, "macos job");
  assert.equal(macos["runs-on"], "macos-latest");
  assert.equal(jobName(doc, "macos"), "Lint, typecheck, unit tests, and pack smoke (macos-latest)");
  assert.equal(jobNumber(doc, "macos", "timeout-minutes"), 60);
  assert.equal(
    jobIf(doc, "macos"),
    "github.event_name == 'schedule' || github.event_name == 'workflow_dispatch'",
  );
  assertCiSteps(macos.steps, false);

  assertPinnedUses(raw, doc);
  assertNoSecretsOrRelease(raw, doc);
});

test("e2e workflow stays on Ubuntu and does not require a package script yet", () => {
  const filePath = path.join(workflowDir, "e2e.yml");
  const raw = readFileSync(filePath, "utf8");
  const doc = parseYaml(raw);
  const workflow = readWorkflow(filePath);

  assert.equal(workflow.name, "E2E");
  assert.deepEqual(triggerNames(doc), ["pull_request", "push", "workflow_call"]);
  assertContentsRead(doc);
  assertConcurrency(doc);
  assert.deepEqual(Object.keys(workflow.jobs), ["e2e", "playwright"]);
  const e2e = workflow.jobs.e2e;
  assert.ok(e2e, "e2e job");
  assert.equal(e2e["runs-on"], "ubuntu-latest");
  assert.equal(jobName(doc, "e2e"), "Playwright shard ${{ matrix.shard }}/4");
  assert.deepEqual(matrixShard(doc, "e2e"), [1, 2, 3, 4]);
  assert.equal(jobFailFast(doc, "e2e"), false);

  const runs = stepRuns(e2e.steps);
  assert.ok(runs.some((run) => run.includes("playwright install --with-deps chromium")));
  assert.ok(runs.some((run) => run.trim() === "node scripts/ci-e2e-shard.mjs"));
  assert.equal(stepEnv(e2e.steps, "End-to-end tests", "SHARDS"), "4");

  const summary = workflow.jobs.playwright;
  assert.ok(summary, "playwright summary job");
  assert.equal(jobName(doc, "playwright"), "Playwright");
  assert.equal(jobIf(doc, "playwright"), "always()");
  assert.deepEqual(jobNeeds(doc, "playwright"), ["e2e"]);
  const summaryRuns = stepRuns(summary.steps).join("\n");
  assert.match(summaryRuns, /needs\.e2e\.result/);
  assert.match(summaryRuns, /!= "success"/);
  assertPinnedUses(raw, doc);
  assertNoSecretsOrRelease(raw, doc);
});

test("audit workflow calls the prompt 156 licence audit and scans with pinned gitleaks", () => {
  const filePath = path.join(workflowDir, "audit.yml");
  const raw = readFileSync(filePath, "utf8");
  const doc = parseYaml(raw);
  const workflow = readWorkflow(filePath);

  assert.equal(workflow.name, "Audit");
  assert.deepEqual(triggerNames(doc), ["pull_request", "push", "workflow_call"]);
  assertContentsRead(doc);
  assertConcurrency(doc);

  const licence = workflow.jobs.licence;
  const scan = workflow.jobs["secret-scan"];
  assert.ok(licence, "licence job");
  assert.ok(scan, "secret-scan job");
  assert.equal(licence["runs-on"], "ubuntu-latest");
  assert.equal(scan["runs-on"], "ubuntu-latest");

  const licenceRun = stepRuns(licence.steps).join("\n");
  assert.match(licenceRun, /pnpm licenses list --json/);
  assert.match(licenceRun, /packages\/qa\/src\/licenses\.ts/);
  assert.match(licenceRun, /auditDeps/);
  assert.match(licenceRun, /AGPL/);
  assert.match(licenceRun, /GPL/);

  const scanRuns = stepRuns(scan.steps).join("\n");
  assert.match(scanRuns, /gitleaks detect|gitleaks git/);
  assert.equal(raw.includes("gitleaks/gitleaks-action"), false);
  assert.equal(raw.includes("GITLEAKS_LICENSE"), false);
  assertPinnedUses(raw, doc);
  assertNoSecretsOrRelease(raw, doc);
});

test("the workflow reader keeps mappings, flow lists, and block scalars", () => {
  const doc = parseYaml(`
name: Sample
on:
  push:
  pull_request:
permissions:
  contents: read
jobs:
  unit:
    runs-on: \${{ matrix.os }}
    strategy:
      matrix:
        os: [ubuntu-latest, windows-latest, macos-latest]
    steps:
      - name: Install
        run: |
          pnpm install --frozen-lockfile
      - name: Typecheck
        run: pnpm exec tsc -b
`);
  assert.equal(doc.name, "Sample");
  const on = doc.on;
  assert.ok(isMap(on));
  assert.equal(on.push, null);
  assert.equal(on.pull_request, null);
  const jobs = doc.jobs;
  assert.ok(isMap(jobs));
  const unit = jobs.unit;
  assert.ok(isMap(unit));
  const strategy = unit.strategy;
  assert.ok(isMap(strategy));
  const matrix = strategy.matrix;
  assert.ok(isMap(matrix));
  assert.deepEqual(matrix.os, ["ubuntu-latest", "windows-latest", "macos-latest"]);
  const steps = unit.steps;
  assert.ok(Array.isArray(steps));
  const install = steps[0];
  assert.ok(isMap(install));
  assert.equal(install.run, "pnpm install --frozen-lockfile\n");
});

function triggerNames(doc: YamlMap): string[] {
  const on = doc.on;
  if (!isMap(on)) {
    throw new Error("workflow is missing on");
  }
  return Object.keys(on).sort();
}

function assertContentsRead(doc: YamlMap): void {
  const permissions = doc.permissions;
  assert.ok(isMap(permissions), "permissions");
  assert.deepEqual(Object.keys(permissions).sort(), ["contents"]);
  assert.equal(permissions.contents, "read");
}

function assertScheduleCron(doc: YamlMap, cron: string): void {
  const on = doc.on;
  if (!isMap(on)) throw new Error("workflow is missing on");
  const schedule = on.schedule;
  if (!Array.isArray(schedule) || schedule.length !== 1) throw new Error("schedule");
  const entry = schedule[0];
  if (!isMap(entry)) throw new Error("schedule entry");
  assert.equal(entry.cron, cron);
}

function assertOsPipeline(
  doc: YamlMap,
  workflow: { jobs: Record<string, WorkflowJob> },
  prefix: "ubuntu" | "windows",
  runsOn: string,
  windowsLongpaths: boolean,
): void {
  const lint = workflow.jobs[`${prefix}-lint`];
  const unit = workflow.jobs[`${prefix}-unit`];
  const pack = workflow.jobs[`${prefix}-pack`];
  const summary = workflow.jobs[prefix];
  assert.ok(lint, `${prefix}-lint`);
  assert.ok(unit, `${prefix}-unit`);
  assert.ok(pack, `${prefix}-pack`);
  assert.ok(summary, prefix);
  assert.equal(lint["runs-on"], runsOn);
  assert.equal(unit["runs-on"], runsOn);
  assert.equal(pack["runs-on"], runsOn);
  assert.equal(summary["runs-on"], runsOn);
  assert.equal(jobName(doc, prefix), `Lint, typecheck, unit tests, and pack smoke (${runsOn})`);
  assert.equal(jobIf(doc, prefix), "always()");
  assert.deepEqual(jobNeeds(doc, prefix), [`${prefix}-lint`, `${prefix}-unit`, `${prefix}-pack`]);
  assert.deepEqual(matrixShard(doc, `${prefix}-unit`), [1, 2, 3, 4]);
  assert.equal(jobFailFast(doc, `${prefix}-unit`), false);

  const lintRuns = stepRuns(lint.steps);
  if (windowsLongpaths) {
    assert.ok(lintRuns.some((run) => run.includes("core.longpaths true")));
    assert.ok(stepRuns(unit.steps).some((run) => run.includes("core.longpaths true")));
    assert.ok(stepRuns(pack.steps).some((run) => run.includes("core.longpaths true")));
  }
  assert.ok(lintRuns.some((run) => run.includes("pnpm install --frozen-lockfile")));
  assert.ok(lintRuns.some((run) => run.includes("pnpm -r run --if-present lint")));
  assert.ok(lintRuns.some((run) => run.includes("pnpm exec tsc -b")));
  assert.ok(lintRuns.some((run) => run.includes("pnpm -r run --if-present eval")));
  assert.equal(stepEnv(lint.steps, "Evals from cassettes", "HH_CASSETTE"), "replay");

  const unitRuns = stepRuns(unit.steps);
  assert.ok(unitRuns.some((run) => run.includes("pnpm install --frozen-lockfile")));
  assert.ok(unitRuns.some((run) => run.trim() === "node scripts/ci-unit-shard.mjs"));
  assert.equal(stepEnv(unit.steps, "Unit tests", "HH_CASSETTE"), "replay");
  assert.equal(stepEnv(unit.steps, "Unit tests", "SHARDS"), "4");

  const packRuns = stepRuns(pack.steps);
  assert.ok(packRuns.some((run) => run.includes("pnpm install --frozen-lockfile")));
  assert.ok(
    packRuns.some((run) => run.trim() === "node --experimental-strip-types --test packages/cli/test/pack-243.test.ts"),
  );

  const summaryRuns = stepRuns(summary.steps).join("\n");
  assert.match(summaryRuns, new RegExp(`needs\\.${prefix}-lint\\.result`));
  assert.match(summaryRuns, new RegExp(`needs\\.${prefix}-unit\\.result`));
  assert.match(summaryRuns, new RegExp(`needs\\.${prefix}-pack\\.result`));
  assert.match(summaryRuns, /!= "success"/);
}

function assertCiSteps(steps: unknown[], windowsLongpaths: boolean): void {
  const runs = stepRuns(steps);
  if (windowsLongpaths) {
    assert.ok(runs.some((run) => run.includes("core.longpaths true")));
  }
  assert.ok(runs.some((run) => run.includes("pnpm install --frozen-lockfile")));
  assert.ok(runs.some((run) => run.includes("pnpm install") && run.includes("warning")));
  assert.ok(runs.some((run) => run.includes("pnpm -r run --if-present lint")));
  assert.ok(runs.some((run) => run.includes("pnpm exec tsc -b")));
  assert.ok(runs.some((run) => run.trim() === "pnpm -r test"));
  assert.ok(runs.some((run) => run.includes("pnpm -r run --if-present eval")));
  assert.ok(
    runs.some((run) => run.trim() === "node --experimental-strip-types --test packages/cli/test/pack-243.test.ts"),
  );
  assert.equal(stepEnv(steps, "Unit tests", "HH_CASSETTE"), "replay");
  assert.equal(stepEnv(steps, "Evals from cassettes", "HH_CASSETTE"), "replay");
}

function jobName(doc: YamlMap, jobId: string): string {
  const jobs = doc.jobs;
  if (!isMap(jobs)) throw new Error("jobs");
  const job = jobs[jobId];
  if (!isMap(job)) throw new Error(jobId);
  const name = job.name;
  if (typeof name !== "string") throw new Error(`${jobId}.name`);
  return name;
}

function jobIf(doc: YamlMap, jobId: string): string {
  const jobs = doc.jobs;
  if (!isMap(jobs)) throw new Error("jobs");
  const job = jobs[jobId];
  if (!isMap(job)) throw new Error(jobId);
  const condition = job.if;
  if (typeof condition !== "string") throw new Error(`${jobId}.if`);
  return condition;
}

function assertConcurrency(doc: YamlMap): void {
  const concurrency = doc.concurrency;
  assert.ok(isMap(concurrency), "concurrency");
  assert.equal(
    concurrency.group,
    "${{ github.workflow }}-${{ github.event.pull_request.number || github.run_id }}",
  );
  assert.equal(concurrency["cancel-in-progress"], "${{ github.ref != 'refs/heads/main' }}");
}

function jobNumber(doc: YamlMap, jobId: string, key: string): number {
  const jobs = doc.jobs;
  if (!isMap(jobs)) throw new Error("jobs");
  const job = jobs[jobId];
  if (!isMap(job)) throw new Error(jobId);
  const value = job[key];
  if (typeof value !== "number") throw new Error(`${jobId}.${key}`);
  return value;
}

function jobFailFast(doc: YamlMap, jobId: string): boolean {
  const jobs = doc.jobs;
  if (!isMap(jobs)) throw new Error("jobs");
  const job = jobs[jobId];
  if (!isMap(job)) throw new Error(jobId);
  const strategy = job.strategy;
  if (!isMap(strategy)) throw new Error("strategy");
  const failFast = strategy["fail-fast"];
  if (typeof failFast !== "boolean") throw new Error("fail-fast");
  return failFast;
}

function matrixShard(doc: YamlMap, jobId: string): number[] {
  const jobs = doc.jobs;
  if (!isMap(jobs)) throw new Error("jobs");
  const job = jobs[jobId];
  if (!isMap(job)) throw new Error(jobId);
  const strategy = job.strategy;
  if (!isMap(strategy)) throw new Error("strategy");
  const matrix = strategy.matrix;
  if (!isMap(matrix)) throw new Error("matrix");
  const shard = matrix.shard;
  if (!Array.isArray(shard) || !shard.every((item) => typeof item === "number")) {
    throw new Error("matrix.shard");
  }
  return shard;
}

function jobNeeds(doc: YamlMap, jobId: string): string[] {
  const jobs = doc.jobs;
  if (!isMap(jobs)) throw new Error("jobs");
  const job = jobs[jobId];
  if (!isMap(job)) throw new Error(jobId);
  const needs = job.needs;
  if (!isStringArray(needs)) throw new Error(`${jobId}.needs`);
  return needs;
}

function stepRuns(steps: unknown[]): string[] {
  const runs: string[] = [];
  for (const step of steps) {
    if (!isMap(step)) continue;
    const run = step.run;
    if (typeof run === "string") runs.push(run);
  }
  return runs;
}

function stepEnv(steps: unknown[], stepName: string, key: string): string | undefined {
  for (const step of steps) {
    if (!isMap(step) || step.name !== stepName) continue;
    const env = step.env;
    if (!isMap(env)) return undefined;
    const value = env[key];
    return typeof value === "string" ? value : undefined;
  }
  return undefined;
}

function assertPinnedUses(raw: string, doc: YamlMap): void {
  const fromDoc = collectUses(doc);
  assert.ok(fromDoc.length > 0);
  for (const ref of fromDoc) {
    const sha = ref.split("@")[1] ?? "";
    assert.match(sha, SHA, ref);
    assert.match(ref, USES_REF, ref);
  }
  const fromText: string[] = [];
  for (const line of raw.split("\n")) {
    const match = /^\s*(?:-\s*)?uses:\s*(\S+)/.exec(line);
    const ref = match?.[1];
    if (!ref) continue;
    assert.match(ref, USES_REF, line.trim());
    fromText.push(ref);
  }
  assert.deepEqual(fromText.sort(), [...fromDoc].sort());
}

function assertNoSecretsOrRelease(raw: string, doc: YamlMap): void {
  assert.equal(raw.includes("secrets."), false);
  const jobs = doc.jobs;
  if (!isMap(jobs)) throw new Error("jobs");
  for (const [id, job] of Object.entries(jobs)) {
    assert.equal(/\b(deploy|publish)\b/i.test(id), false, id);
    if (!isMap(job)) continue;
    const name = job.name;
    if (typeof name === "string") {
      assert.equal(/\b(deploy|publish)\b/i.test(name), false, name);
    }
    const steps = job.steps;
    if (!Array.isArray(steps)) continue;
    for (const step of steps) {
      if (!isMap(step)) continue;
      for (const field of ["name", "run", "uses"] as const) {
        const value = step[field];
        if (typeof value !== "string") continue;
        assert.equal(/\b(deploy|publish)\b/i.test(value), false, value);
        assert.equal(/\b(npm|pnpm|yarn)\s+publish\b/.test(value), false, value);
      }
    }
  }
}

function collectUses(value: YamlValue): string[] {
  const found: string[] = [];
  walk(value, (node) => {
    if (!isMap(node)) return;
    const uses = node.uses;
    if (typeof uses === "string") found.push(uses);
  });
  return found;
}

function walk(value: YamlValue, visit: (node: YamlValue) => void): void {
  visit(value);
  if (Array.isArray(value)) {
    for (const item of value) walk(item, visit);
    return;
  }
  if (isMap(value)) {
    for (const child of Object.values(value)) walk(child, visit);
  }
}

function isMap(value: YamlValue | unknown): value is YamlMap {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStringArray(value: YamlValue | unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

interface Line {
  indent: number;
  text: string;
  index: number;
}

export function parseYaml(source: string): YamlMap {
  const text = source.charCodeAt(0) === 0xfeff ? source.slice(1) : source;
  const lines = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
  let cursor = 0;

  function peek(): Line | null {
    let index = cursor;
    while (index < lines.length) {
      const raw = lines[index] ?? "";
      if (raw.includes("\t")) {
        throw new Error(`line ${index + 1}: tabs are not allowed`);
      }
      if (raw.trim() === "" || raw.trimStart().startsWith("#")) {
        index += 1;
        continue;
      }
      return {
        indent: raw.length - raw.trimStart().length,
        text: stripComment(raw.trim()),
        index,
      };
    }
    return null;
  }

  function take(line: Line): void {
    cursor = line.index + 1;
  }

  function readBlock(parentIndent: number, stripFinalNewline: boolean): string {
    const buf: string[] = [];
    let base: number | null = null;
    while (cursor < lines.length) {
      const raw = lines[cursor] ?? "";
      if (raw.trim() === "") {
        if (base !== null) buf.push("");
        cursor += 1;
        continue;
      }
      const indent = raw.length - raw.trimStart().length;
      if (indent <= parentIndent) break;
      if (base === null) base = indent;
      if (indent < base) {
        throw new Error(`line ${cursor + 1}: block scalar lost its indent`);
      }
      buf.push(raw.slice(base));
      cursor += 1;
    }
    const joined = buf.join("\n");
    if (stripFinalNewline) return joined.replace(/\n*$/, "");
    return `${joined}\n`;
  }

  function assignPair(map: YamlMap, text: string, keyIndent: number): void {
    const splitAt = indexOfKeyColon(text);
    if (splitAt < 0) {
      throw new Error(`expected key: value, received ${text}`);
    }
    const key = text.slice(0, splitAt).trim();
    const rawValue = text.slice(splitAt + 1).trim();
    if (key.length === 0) throw new Error("empty key");
    if (rawValue === "|" || rawValue === "|-" || rawValue === ">" || rawValue === ">-") {
      map[key] = readBlock(keyIndent, rawValue.endsWith("-"));
      return;
    }
    if (rawValue === "") {
      const next = peek();
      if (!next || next.indent <= keyIndent) {
        map[key] = null;
        return;
      }
      map[key] = next.text.startsWith("- ") || next.text === "-"
        ? parseSequence(next.indent)
        : parseMap(next.indent);
      return;
    }
    map[key] = parseScalarOrFlow(rawValue);
  }

  function parseMap(mapIndent: number): YamlMap {
    const map: YamlMap = {};
    while (true) {
      const line = peek();
      if (!line || line.indent !== mapIndent) break;
      if (line.text.startsWith("- ") || line.text === "-") break;
      take(line);
      assignPair(map, line.text, line.indent);
    }
    return map;
  }

  function parseSequence(seqIndent: number): YamlValue[] {
    const items: YamlValue[] = [];
    while (true) {
      const line = peek();
      if (!line || line.indent !== seqIndent) break;
      if (!line.text.startsWith("- ") && line.text !== "-") break;
      take(line);
      const after = line.text === "-" ? "" : line.text.slice(1).trim();
      if (after === "") {
        const next = peek();
        if (!next || next.indent <= seqIndent) {
          items.push(null);
        } else {
          items.push(next.text.startsWith("- ") ? parseSequence(next.indent) : parseMap(next.indent));
        }
        continue;
      }
      if (isKeyValue(after)) {
        const map: YamlMap = {};
        assignPair(map, after, seqIndent);
        while (true) {
          const next = peek();
          if (!next || next.indent <= seqIndent) break;
          if (next.text.startsWith("- ") || next.text === "-") break;
          take(next);
          assignPair(map, next.text, next.indent);
        }
        items.push(map);
        continue;
      }
      items.push(parseScalarOrFlow(after));
    }
    return items;
  }

  const first = peek();
  if (!first) throw new Error("empty workflow");
  const doc = parseMap(first.indent);
  const leftover = peek();
  if (leftover) {
    throw new Error(`line ${leftover.index + 1}: unexpected ${leftover.text}`);
  }
  return doc;
}

function parseScalarOrFlow(text: string): YamlValue {
  if (text.startsWith("[") && text.endsWith("]")) {
    const inner = text.slice(1, -1).trim();
    if (inner === "") return [];
    return splitCommas(inner).map((part) => parseScalar(part.trim()));
  }
  return parseScalar(text);
}

function parseScalar(text: string): YamlScalar {
  if (text === "null" || text === "~" || text === "") return null;
  if (text === "true") return true;
  if (text === "false") return false;
  if (/^-?\d+$/.test(text)) return Number(text);
  if (text.startsWith('"') && text.endsWith('"') && text.length >= 2) {
    return text.slice(1, -1).replace(/\\n/g, "\n").replace(/\\"/g, '"').replace(/\\\\/g, "\\");
  }
  if (text.startsWith("'") && text.endsWith("'") && text.length >= 2) {
    return text.slice(1, -1).replace(/''/g, "'");
  }
  return text;
}

function isKeyValue(text: string): boolean {
  return indexOfKeyColon(text) >= 0;
}

function indexOfKeyColon(text: string): number {
  let quote: "'" | '"' | null = null;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quote) {
      if (char === quote && text[index - 1] !== "\\") quote = null;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      continue;
    }
    if (char !== ":") continue;
    const next = text[index + 1];
    if (next === undefined || next === " " || next === "\t") return index;
  }
  return -1;
}

function stripComment(text: string): string {
  let quote: "'" | '"' | null = null;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quote) {
      if (char === quote && text[index - 1] !== "\\") quote = null;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      continue;
    }
    if (char === "#" && (index === 0 || text[index - 1] === " ")) {
      return text.slice(0, index).trimEnd();
    }
  }
  return text.trimEnd();
}

function splitCommas(text: string): string[] {
  const parts: string[] = [];
  let quote: "'" | '"' | null = null;
  let start = 0;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quote) {
      if (char === quote && text[index - 1] !== "\\") quote = null;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      continue;
    }
    if (char === ",") {
      parts.push(text.slice(start, index));
      start = index + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}
