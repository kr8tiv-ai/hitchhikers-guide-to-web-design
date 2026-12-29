/**
 * One pack. One install. The file is skipped by the package test script
 * so a normal `pnpm test` does not pack. CI runs this file on its own.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createServer as createHttpServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  approveRequiredSketches,
  featureRequirementId,
  hiddenChildOptions,
  launchSpec,
  pageRequirementId,
  planFromBrief,
  renderSiteBrief,
  writeDesignExports,
  writeDesignLock,
  writeSectionLineup,
  type SiteBrief,
} from "@hitchhiker/engine";
import { removeTempDir } from "./remove-temp.ts";

const DESK_PORT = 4175;
const TARBALL_BUDGET = 25 * 1024 * 1024;
const cliRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const manifestPath = path.join(cliRoot, "package.json");

interface RunResult {
  status: number | null;
  stdout: string;
  stderr: string;
  error: string;
}

test("npm pack stays within 25 MB and the installed hh serves the desk", { timeout: 30 * 60 * 1000 }, async () => {
  const original = readFileSync(manifestPath, "utf8");
  const beforeTgz = new Set(tgzNames(cliRoot));
  const work = mkdtempSync(path.join(os.tmpdir(), "hh-pack-243-"));
  const packDest = path.join(work, "pack");
  const prefix = path.join(work, "install");
  const project = path.join(work, "project");
  mkdirSync(packDest);
  mkdirSync(prefix);
  mkdirSync(project);
  let desk: ChildProcess | null = null;
  try {
    await resetManifest(original);
    const packed = runCommand("npm", ["pack", "--json", "--pack-destination", packDest], {
      cwd: cliRoot,
      timeout: 10 * 60 * 1000,
    });
    assert.equal(
      packed.status,
      0,
      `npm pack failed\n${packed.stdout}\n${packed.stderr}\n${packed.error}`,
    );
    const tarball = tarballFromPack(packed.stdout, packDest);
    const bytes = statSync(tarball).size;
    assert.ok(bytes > 0, "tarball is empty");
    assert.ok(
      bytes <= TARBALL_BUDGET,
      `tarball is ${bytes} bytes, over the ${TARBALL_BUDGET} byte budget`,
    );

    const archive = readTarball(tarball);
    const manifestFile = archive.files.get("package/package.json");
    assert.ok(manifestFile, "tarball is missing package/package.json");
    const manifest = JSON.parse(manifestFile.toString("utf8")) as Record<string, unknown>;
    assert.equal(JSON.stringify(manifest).includes("workspace:"), false);
    assertNoRuntimeTypeScript(manifest);
    assertAllowlist(manifest.files);
    assertPackedLicense(archive);
    for (const name of archive.names) {
      const rel = name.replaceAll("\\", "/").replace(/^\.\//, "").replace(/^package\//, "");
      const hit = tarballExcluded(rel);
      assert.equal(hit, null, `${name} is inside excluded ${hit ?? ""}`);
    }
    const binTarget = binPath(manifest);
    const binFile = archive.files.get(`package/${binTarget.replace(/^\.\//, "")}`);
    assert.ok(binFile, `tarball is missing ${binTarget}`);
    const firstLine = binFile.toString("utf8").split("\n", 1)[0] ?? "";
    assert.equal(firstLine, "#!/usr/bin/env node");
    assert.equal(firstLine.includes(".ts"), false);

    writeFileSync(
      path.join(prefix, "package.json"),
      `${JSON.stringify({ name: "hh-pack-smoke", private: true, version: "0.0.0" })}\n`,
    );
    const installed = runCommand(
      "npm",
      ["install", "--ignore-scripts", "--no-audit", "--no-fund", "--prefix", prefix, tarball],
      { cwd: prefix, timeout: 20 * 60 * 1000 },
    );
    assert.equal(
      installed.status,
      0,
      `npm install failed\n${installed.stdout}\n${installed.stderr}\n${installed.error}`,
    );

    const binDir = path.join(prefix, "node_modules", ".bin");
    if (process.platform === "win32") {
      const shim = path.join(binDir, "hh.cmd");
      assert.equal(statSync(shim).isFile(), true, "npm did not link the hh bin");
      const shimText = readFileSync(shim, "utf8");
      assert.match(shimText, /dist[/\\]main\.js/);
      assert.equal(shimText.includes("main.ts"), false);
      assert.equal(shimText.includes("--experimental-strip-types"), false);
    } else {
      // npm links the POSIX bin as a symlink. Reading it returns the bundle, not a cmd shim.
      assertPosixHhBin(path.join(binDir, "hh"), prefix, manifest);
    }

    const env = smokeEnv(binDir);
    const version = runCommand("hh", ["--version"], { cwd: project, env, timeout: 60_000 });
    assert.equal(version.status, 0, `hh --version failed\n${version.stdout}\n${version.stderr}\n${version.error}`);
    assert.equal(version.stdout.trim(), manifest.version);

    const doctor = runCommand("hh", ["doctor"], { cwd: project, env, timeout: 120_000 });
    assert.equal(doctor.status, 0, `hh doctor failed\n${doctor.stdout}\n${doctor.stderr}\n${doctor.error}`);
    assert.match(doctor.stdout, /^node: /);

    const port = await reservePort();
    assert.notEqual(port, DESK_PORT);
    desk = startHh(["app", "--no-open", "--port", String(port)], { cwd: project, env });
    const logs = collect(desk);
    const url = await waitForUrl(desk, port, logs);
    assert.equal(url, `http://127.0.0.1:${port}/`);
    const response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(20_000) });
    const body = await response.text();
    assert.equal(response.status, 200, body.slice(0, 400));
    assert.ok(body.length > 0, "the desk returned an empty page");
  } finally {
    await stopChild(desk);
    removeTempDir(work);
    await resetManifest(original);
    for (const name of tgzNames(cliRoot)) {
      if (!beforeTgz.has(name)) removeTempDir(path.join(cliRoot, name));
    }
  }
});

test(
  "a standalone install draws, imports, builds, previews, and compares offline",
  { timeout: 30 * 60 * 1000 },
  async () => {
    delete process.env.HH_LIVE;
    process.env.HH_CASSETTE = "replay";
    const original = readFileSync(manifestPath, "utf8");
    const beforeTgz = new Set(tgzNames(cliRoot));
    const work = mkdtempSync(path.join(os.tmpdir(), "hh-pack-033-"));
    const packDest = path.join(work, "pack");
    const prefix = path.join(work, "install");
    const deskProject = path.join(work, "desk-project");
    const project = path.join(work, "blueprint-project");
    const stubDir = path.join(work, "stubs");
    const stillDir = path.join(work, "stills");
    mkdirSync(packDest);
    mkdirSync(prefix);
    mkdirSync(deskProject);
    mkdirSync(project);
    mkdirSync(stubDir);
    mkdirSync(stillDir);
    let desk: ChildProcess | null = null;
    const log: string[] = [];
    try {
      await resetManifest(original);
      const packed = runCommand("npm", ["pack", "--json", "--pack-destination", packDest], {
        cwd: cliRoot,
        timeout: 10 * 60 * 1000,
      });
      assert.equal(packed.status, 0, `npm pack failed\n${packed.stdout}\n${packed.stderr}\n${packed.error}`);
      const tarball = tarballFromPack(packed.stdout, packDest);
      const bytes = statSync(tarball).size;
      assert.ok(bytes <= TARBALL_BUDGET, `tarball is ${bytes} bytes, over the ${TARBALL_BUDGET} byte budget`);
      const archive = readTarball(tarball);
      for (const rel of [
        "dist/shipped/packages/assets/src/blueprint-generate.js",
        "dist/shipped/packages/qa/src/comp-compare.js",
        "dist/shipped/packages/qa/src/site-design-gates.js",
        "dist/shipped/packages/qa/src/scene-review.js",
        "dist/shipped/packages/deploy/src/preview.js",
      ]) {
        assert.ok(archive.files.has(`package/${rel}`), `tarball is missing ${rel}`);
      }
      assertPackedLicense(archive);

      writeFileSync(
        path.join(prefix, "package.json"),
        `${JSON.stringify({ name: "hh-pack-standalone", private: true, version: "0.0.0" })}\n`,
      );
      const installed = runCommand(
        "npm",
        ["install", "--ignore-scripts", "--no-audit", "--no-fund", "--prefix", prefix, tarball],
        { cwd: prefix, timeout: 20 * 60 * 1000 },
      );
      assert.equal(installed.status, 0, `npm install failed\n${installed.stdout}\n${installed.stderr}\n${installed.error}`);

      const binDir = path.join(prefix, "node_modules", ".bin");
      writeGrokStub(stubDir, stillDir, project);
      const env = standaloneEnv(binDir, stubDir, work);
      assertInstalledHh(binDir, prefix, env);

      const chromium = runCommand(
        process.execPath,
        [path.join(prefix, "node_modules", "playwright", "cli.js"), "install", "chromium"],
        { cwd: prefix, env, timeout: 10 * 60 * 1000 },
      );
      assert.equal(
        chromium.status,
        0,
        `playwright install chromium failed\n${chromium.stdout}\n${chromium.stderr}\n${chromium.error}`,
      );

      const port = await reservePort();
      desk = startHh(["app", "--project", deskProject, "--no-open", "--port", String(port)], {
        cwd: deskProject,
        env,
      });
      const deskLogs = collect(desk);
      const deskUrl = await waitForUrl(desk, port, deskLogs);
      const home = await fetch(deskUrl, { redirect: "manual", signal: AbortSignal.timeout(20_000) });
      const homeBody = await home.text();
      assert.equal(home.status, 200, homeBody.slice(0, 400));
      const csrf = tokenFrom(homeBody);
      const session = sessionFrom(homeBody);
      const started = await fetch(`${deskUrl}api/project/guided-sample`, {
        method: "POST",
        redirect: "manual",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ csrf, projectSession: session }).toString(),
        signal: AbortSignal.timeout(30_000),
      });
      assert.equal(started.status, 303, await started.text());
      const sample = await fetch(`${deskUrl}approve`, { redirect: "manual", signal: AbortSignal.timeout(20_000) });
      const sampleBody = await sample.text();
      assert.equal(sample.status, 200, sampleBody.slice(0, 400));
      assert.match(sampleBody, /Mostly Towels|guided sample|Guided sample/i);
      log.push("opened the guided sample and the desk");
      await stopChild(desk);
      desk = null;

      seedStandaloneProject(project);
      await writeStandaloneStills(prefix, project, stillDir);
      log.push("wrote offline blueprint stills");

      const quoted = runHh(["imagine", "scenes", "quote", "--project", project], { cwd: project, env, timeout: 60_000 });
      assertCleanRun("scene quote", quoted);
      assert.equal(quoted.status, 0, quoted.stdout + quoted.stderr);
      // Later sections wait until the hero is locked, so the hero can travel as reference 1.
      drawStandaloneScenes(project, env, "hero draw");
      approveStandaloneScene(project, env, "hero");
      drawStandaloneScenes(project, env, "later scene draw");
      for (const section of STANDALONE_SECTIONS) {
        if (section.id === "hero") continue;
        approveStandaloneScene(project, env, section.id);
      }
      log.push("drew and approved scene options through the blueprint path");

      const transition = runHh(
        ["imagine", "transitions", "generate", "--project", project, "--yes"],
        { cwd: project, env, timeout: 2 * 60 * 1000 },
      );
      assertCleanRun("transition draw", transition);
      const transitionText = `${transition.stdout}\n${transition.stderr}`;
      if (transition.status === 0) {
        for (const seam of STANDALONE_SEAMS) {
          const clipRel = `reference/transitions/${seam.from}-${seam.to}/option-1.mp4`;
          const clip = path.join(project, clipRel);
          assert.equal(existsSync(clip), true, `missing transition ${seam.from}-${seam.to}`);
          const approved = runHh(
            [
              "imagine",
              "transitions",
              "approve",
              "--project",
              project,
              "--from",
              seam.from,
              "--to",
              seam.to,
              "--file",
              clipRel,
            ],
            { cwd: project, env, timeout: 60_000 },
          );
          assertCleanRun(`transition approve ${seam.from}-${seam.to}`, approved);
          assert.equal(approved.status, 0, approved.stdout + approved.stderr);
        }
      } else {
        assert.match(transitionText, /cannot pin both ends|designed handover/i);
        for (const seam of STANDALONE_SEAMS) {
          const fallback = runHh(
            ["imagine", "transitions", "fallback", "--project", project, "--from", seam.from, "--to", seam.to],
            { cwd: project, env, timeout: 60_000 },
          );
          assertCleanRun(`transition fallback ${seam.from}-${seam.to}`, fallback);
          assert.equal(fallback.status, 0, fallback.stdout + fallback.stderr);
        }
      }
      log.push("drew a transition through the blueprint path");

      const uploadPng = path.join(work, "import-hero.png");
      copyFileSync(path.join(stillDir, "hero.png"), uploadPng);
      const uploaded = runHh(
        ["imagine", "scenes", "upload", "--project", project, "--section", "hero", "--file", uploadPng],
        { cwd: project, env, timeout: 60_000 },
      );
      assertCleanRun("scene image import", uploaded);
      assert.equal(uploaded.status, 0, uploaded.stdout + uploaded.stderr);
      log.push("imported a scene image");

      const blueprintPort = await reservePort();
      desk = startHh(["app", "--project", project, "--no-open", "--port", String(blueprintPort)], {
        cwd: project,
        env,
      });
      const blueprintLogs = collect(desk);
      const blueprintUrl = await waitForUrl(desk, blueprintPort, blueprintLogs);
      const approvePage = await fetch(`${blueprintUrl}approve`, {
        redirect: "manual",
        signal: AbortSignal.timeout(20_000),
      });
      const approveBody = await approvePage.text();
      assert.equal(approvePage.status, 200, approveBody.slice(0, 400));
      const glb = readFileSync(path.join(cliRoot, "..", "assets", "test", "fixtures", "three-d", "triangle.glb"));
      const glbUpload = await postMultipart(
        `${blueprintUrl}api/blueprint-upload?csrf=${encodeURIComponent(tokenFrom(approveBody))}&kind=glb&section=hero&projectSession=${encodeURIComponent(sessionFrom(approveBody))}`,
        sessionFrom(approveBody),
        "triangle.glb",
        "model/gltf-binary",
        glb,
      );
      assert.equal(glbUpload.status, 303, glbUpload.body.slice(0, 400));
      assert.equal(existsSync(path.join(project, "assets", "production", "hero.glb")), true);
      log.push("imported a GLB");
      await stopChild(desk);
      desk = null;

      const exported = runHh(["imagine", "export", "--project", project], { cwd: project, env, timeout: 60_000 });
      assertCleanRun("export", exported);
      assert.equal(exported.status, 0, exported.stdout + exported.stderr);
      log.push("exported the blueprint spec");

      const built = runHh(["build", "--resume", "--project", project], {
        cwd: project,
        env,
        timeout: 10 * 60 * 1000,
      });
      assertCleanRun("build", built);
      assert.equal(built.status, 0, built.stdout + built.stderr);
      assert.equal(existsSync(path.join(project, "dist", "index.html")), true, "build did not write dist/index.html");
      log.push("built the site from the installed package");

      const previewPort = await reservePort();
      desk = startHh(["app", "--project", project, "--no-open", "--port", String(previewPort)], {
        cwd: project,
        env,
      });
      const previewLogs = collect(desk);
      const previewUrl = await waitForUrl(desk, previewPort, previewLogs);
      const preview = await fetch(`${previewUrl}site-preview/`, {
        redirect: "manual",
        signal: AbortSignal.timeout(20_000),
      });
      const previewBody = await preview.text();
      assert.equal(preview.status, 200, previewBody.slice(0, 400));
      assert.match(previewBody, /Still water at the lake/);
      log.push("opened the local preview");

      const reports = readdirSync(path.join(project, ".hitchhiker", "qa"))
        .filter((name) => /^blueprint-compare-.+\.json$/.test(name))
        .sort();
      assert.ok(reports.length > 0, "blueprint visual comparison wrote no report");
      const unclean: string[] = [];
      for (const name of reports) {
        const raw = readFileSync(path.join(project, ".hitchhiker", "qa", name), "utf8");
        const report = JSON.parse(raw) as { clean?: unknown };
        if (report.clean !== true) unclean.push(`${name}\n${raw}`);
      }
      assert.equal(unclean.length, 0, `blueprint visual comparison was not clean\n${unclean.join("\n")}\n${compareDiagnostics(project, built)}`);
      const comparePage = await fetch(`${previewUrl}approve`, {
        redirect: "manual",
        signal: AbortSignal.timeout(20_000),
      });
      const compareBody = await comparePage.text();
      assert.equal(comparePage.status, 200, compareBody.slice(0, 400));
      assert.match(compareBody, /data-blueprint-compare/);
      log.push("ran the blueprint visual comparison");
      process.stdout.write(`${log.join("\n")}\n`);
    } finally {
      await stopChild(desk);
      removeTempDir(work);
      await resetManifest(original);
      for (const name of tgzNames(cliRoot)) {
        if (!beforeTgz.has(name)) removeTempDir(path.join(cliRoot, name));
      }
    }
  },
);

function tgzNames(dir: string): string[] {
  return readdirSync(dir).filter((name) => name.endsWith(".tgz"));
}

async function resetManifest(original: string): Promise<void> {
  const mod = await import(pathToFileURL(path.join(cliRoot, "pack-manifest.mjs")).href) as {
    restorePackManifest: () => Promise<void>;
  };
  await mod.restorePackManifest();
  await removeTempDir(path.join(os.tmpdir(), "hitchhikers-guide-pack-backup.json"));
  if (readFileSync(manifestPath, "utf8") !== original) writeFileSync(manifestPath, original);
}

function runCommand(
  command: string,
  args: readonly string[],
  options: { cwd: string; env?: NodeJS.ProcessEnv; timeout: number },
): RunResult {
  const env = options.env ?? process.env;
  const spec = launchSpec(command, args, env);
  const result = spawnSync(
    spec.file,
    spec.args,
    hiddenChildOptions({
      cwd: options.cwd,
      env,
      encoding: "utf8" as const,
      timeout: options.timeout,
      maxBuffer: 64 * 1024 * 1024,
      windowsVerbatimArguments: spec.verbatim,
      stdio: ["ignore", "pipe", "pipe"] as ["ignore", "pipe", "pipe"],
    }),
  );
  return {
    status: result.status,
    stdout: typeof result.stdout === "string" ? result.stdout : "",
    stderr: typeof result.stderr === "string" ? result.stderr : "",
    error: result.error instanceof Error ? result.error.message : "",
  };
}

function smokeEnv(binDir: string): NodeJS.ProcessEnv {
  const next: NodeJS.ProcessEnv = { ...process.env };
  for (const key of ["HH_LIVE", "HH_CASSETTE", "HH_ALLOW_CASSETTE", "NODE_TEST_CONTEXT"]) {
    delete next[key];
  }
  if (typeof next.NODE_OPTIONS === "string") {
    const cleaned = next.NODE_OPTIONS.replaceAll("--experimental-strip-types", "").replace(/\s+/g, " ").trim();
    if (cleaned.length === 0) delete next.NODE_OPTIONS;
    else next.NODE_OPTIONS = cleaned;
  }
  const pathKey = Object.keys(next).find((name) => name.toUpperCase() === "PATH") ?? "PATH";
  const current = next[pathKey] ?? "";
  next[pathKey] = [binDir, current].filter((part) => part.length > 0).join(path.delimiter);
  return next;
}

function tarballFromPack(stdout: string, packDest: string): string {
  const start = stdout.indexOf("[");
  const end = stdout.lastIndexOf("]");
  assert.ok(start >= 0 && end > start, `npm pack did not print JSON\n${stdout}`);
  const parsed: unknown = JSON.parse(stdout.slice(start, end + 1));
  assert.ok(Array.isArray(parsed) && parsed.length > 0, "npm pack JSON was empty");
  const first = parsed[0] as { filename?: unknown };
  assert.equal(typeof first.filename, "string");
  const filename = first.filename;
  const file = path.isAbsolute(filename) ? filename : path.join(packDest, filename);
  assert.equal(statSync(file).isFile(), true, `missing tarball ${file}`);
  return file;
}

function assertPackedLicense(archive: { files: Map<string, Buffer> }): void {
  const license = archive.files.get("package/LICENSE");
  assert.ok(license, "tarball is missing package/LICENSE");
  assert.match(license.toString("utf8"), /^MIT License/);
  const readme = archive.files.get("package/README.md");
  assert.ok(readme, "tarball is missing package/README.md");
  assert.match(readme.toString("utf8"), /node scripts\/start\.mjs/);
}

function assertAllowlist(files: unknown): void {
  assert.ok(Array.isArray(files) && files.length > 0, "packed files allowlist is empty");
  assert.ok(files.includes("dist"), "packed files allowlist does not ship dist");
  assert.ok(files.includes("LICENSE"), "packed files allowlist does not ship LICENSE");
  assert.ok(files.includes("README.md"), "packed files allowlist does not ship README.md");
  for (const entry of files) {
    assert.equal(typeof entry, "string");
    const hit = allowlistExcluded(entry);
    assert.equal(hit, null, `files entry ${String(entry)} includes ${hit ?? ""}`);
  }
}

function allowlistExcluded(entry: string): string | null {
  const value = entry.replaceAll("\\", "/").replace(/^\.\//, "").replace(/\/$/, "");
  if (value.length === 0 || value === "." || value === "*" || value === "**") return "the whole package";
  if (value === "vendor" || value.startsWith("vendor/")) return "vendor/";
  if (value === "context" || value.startsWith("context/")) return "context/";
  if (value === "hh-build-plan" || value.startsWith("hh-build-plan/")) return "hh-build-plan/";
  if (value === "docs" || value === "docs/assets" || value.startsWith("docs/assets/ui-")) {
    return "docs/assets/ui-*";
  }
  return null;
}

function tarballExcluded(rel: string): string | null {
  const value = rel.replaceAll("\\", "/").replace(/^\.\//, "");
  if (value === "vendor" || value.startsWith("vendor/")) return "vendor/";
  if (value === "context" || value.startsWith("context/")) return "context/";
  if (value === "hh-build-plan" || value.startsWith("hh-build-plan/")) return "hh-build-plan/";
  if (value.startsWith("docs/assets/")) {
    const name = value.slice("docs/assets/".length).split("/")[0] ?? "";
    if (name.startsWith("ui-")) return "docs/assets/ui-*";
  }
  return null;
}

function assertNoRuntimeTypeScript(manifest: Record<string, unknown>): void {
  const targets = [
    ...runtimeTargets(manifest.bin),
    ...runtimeTargets(manifest.main),
    ...runtimeTargets(manifest.exports),
  ];
  assert.ok(targets.length > 0, "packed manifest has no bin, main, or exports");
  for (const target of targets) {
    assert.equal(target.endsWith(".ts") || target.endsWith(".tsx") || target.endsWith(".mts"), false, target);
  }
  const bin = manifest.bin;
  assert.equal(typeof bin, "object");
  assert.ok(bin !== null);
  const hh = (bin as { hh?: unknown }).hh;
  assert.equal(hh, "./dist/main.js");
  assert.equal(manifest.main, "./dist/main.js");
}

function runtimeTargets(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap((item) => runtimeTargets(item));
  if (typeof value === "object" && value !== null) {
    return Object.values(value as Record<string, unknown>).flatMap((item) => runtimeTargets(item));
  }
  return [];
}

function assertPosixHhBin(shim: string, prefix: string, manifest: Record<string, unknown>): void {
  assert.equal(lstatSync(shim).isSymbolicLink(), true, "npm did not link the hh bin");
  const resolved = realpathSync(shim);
  const pkgName = manifest.name;
  assert.equal(typeof pkgName, "string");
  const installedPkg = realpathSync(path.join(prefix, "node_modules", pkgName));
  const rel = path.relative(installedPkg, resolved).replaceAll("\\", "/");
  assert.equal(rel, "dist/main.js", `hh bin resolves to ${resolved}`);
  const targetText = readFileSync(resolved, "utf8");
  const shebang = targetText.split("\n", 1)[0] ?? "";
  assert.equal(shebang, "#!/usr/bin/env node");
  assert.equal(shebang.includes("--experimental-strip-types"), false);
}

function binPath(manifest: Record<string, unknown>): string {
  const bin = manifest.bin;
  assert.equal(typeof bin, "object");
  assert.ok(bin !== null);
  const hh = (bin as { hh?: unknown }).hh;
  assert.equal(typeof hh, "string");
  return hh;
}

interface Archive {
  names: string[];
  files: Map<string, Buffer>;
}

function readTarball(file: string): Archive {
  const raw = gunzipSync(readFileSync(file));
  const names: string[] = [];
  const files = new Map<string, Buffer>();
  let offset = 0;
  let pendingName: string | null = null;
  let pendingPax: Record<string, string> | null = null;
  while (offset + 512 <= raw.length) {
    const header = raw.subarray(offset, offset + 512);
    offset += 512;
    if (header.every((byte) => byte === 0)) break;
    const size = Number.parseInt(header.toString("utf8", 124, 136).replace(/\0/g, "").trim(), 8);
    const stored = Number.isFinite(size) && size > 0 ? size : 0;
    const data = raw.subarray(offset, offset + stored);
    offset += Math.ceil(stored / 512) * 512;
    const typeflag = String.fromCharCode(header[156] ?? 0);
    if (typeflag === "L") {
      pendingName = data.toString("utf8").replace(/\0+$/u, "");
      continue;
    }
    if (typeflag === "x") {
      pendingPax = parsePax(data);
      continue;
    }
    if (typeflag === "g" || typeflag === "K") continue;
    const ustarName = ustarPath(header);
    const name = pendingPax?.path ?? pendingName ?? ustarName;
    pendingName = null;
    pendingPax = null;
    if (name.length === 0) continue;
    const storedName = name.replaceAll("\\", "/").replace(/^\.\//, "");
    names.push(storedName);
    if (typeflag === "0" || typeflag === "\0") files.set(storedName, Buffer.from(data));
  }
  return { names, files };
}

function ustarPath(header: Buffer): string {
  const name = header.toString("utf8", 0, 100).replace(/\0.*$/u, "");
  const prefix = header.toString("utf8", 345, 500).replace(/\0.*$/u, "");
  return prefix.length > 0 ? `${prefix}/${name}` : name;
}

function parsePax(data: Buffer): Record<string, string> {
  const text = data.toString("utf8");
  const fields: Record<string, string> = {};
  let cursor = 0;
  while (cursor < text.length) {
    const space = text.indexOf(" ", cursor);
    if (space < 0) break;
    const length = Number.parseInt(text.slice(cursor, space), 10);
    if (!Number.isFinite(length) || length <= 0) break;
    const record = text.slice(cursor, cursor + length);
    const body = record.slice(space - cursor + 1);
    const eq = body.indexOf("=");
    if (eq > 0) {
      const key = body.slice(0, eq);
      let value = body.slice(eq + 1);
      if (value.endsWith("\n")) value = value.slice(0, -1);
      fields[key] = value;
    }
    cursor += length;
  }
  return fields;
}

function startHh(
  args: readonly string[],
  options: { cwd: string; env: NodeJS.ProcessEnv },
): ChildProcess {
  const spec = launchSpec("hh", args, options.env);
  return spawn(
    spec.file,
    spec.args,
    hiddenChildOptions({
      cwd: options.cwd,
      env: options.env,
      windowsVerbatimArguments: spec.verbatim,
      stdio: ["ignore", "pipe", "pipe"] as ["ignore", "pipe", "pipe"],
    }),
  );
}

function collect(child: ChildProcess): { out: () => string; err: () => string } {
  let out = "";
  let err = "";
  child.stdout?.setEncoding("utf8");
  child.stderr?.setEncoding("utf8");
  child.stdout?.on("data", (chunk: string) => {
    out = `${out}${chunk}`.slice(-200_000);
  });
  child.stderr?.on("data", (chunk: string) => {
    err = `${err}${chunk}`.slice(-200_000);
  });
  return {
    out: () => out,
    err: () => err,
  };
}

async function waitForUrl(
  child: ChildProcess,
  port: number,
  logs: { out: () => string; err: () => string },
): Promise<string> {
  const expected = `http://127.0.0.1:${port}/`;
  const started = Date.now();
  while (Date.now() - started < 90_000) {
    if (logs.out().includes(expected)) return expected;
    if (child.exitCode !== null) {
      throw new Error(`desk exited ${child.exitCode}\n${logs.out()}\n${logs.err()}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`desk did not listen on ${expected}\n${logs.out()}\n${logs.err()}`);
}

function reservePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const tryAt = (port: number): void => {
      if (port >= 46200) {
        reject(new Error("No free port for the packed desk."));
        return;
      }
      if (port === DESK_PORT) {
        tryAt(port + 1);
        return;
      }
      const server = createServer();
      const next = (): void => {
        server.close();
        tryAt(port + 1);
      };
      server.once("error", next);
      server.listen(port, "127.0.0.1", () => {
        server.removeAllListeners("error");
        server.close((error) => {
          if (error) reject(error);
          else resolve(port);
        });
      });
    };
    tryAt(46100);
  });
}

async function stopChild(child: ChildProcess | null): Promise<void> {
  if (child === null) return;
  if (child.exitCode !== null || child.signalCode !== null) return;
  const pid = child.pid;
  if (process.platform === "win32" && pid !== undefined) {
    spawnSync(
      "taskkill",
      ["/PID", String(pid), "/T", "/F"],
      hiddenChildOptions({
        encoding: "utf8" as const,
        stdio: ["ignore", "pipe", "pipe"] as ["ignore", "pipe", "pipe"],
      }),
    );
  } else {
    child.kill("SIGTERM");
  }
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      if (child.exitCode === null) child.kill("SIGKILL");
      resolve();
    }, 8_000);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

const STANDALONE_SECTIONS = [
  { id: "hero", title: "Hero", purpose: "Open the still-lake visit." },
  { id: "story", title: "Story", purpose: "Walk the quiet path beside the lake." },
  { id: "offer", title: "Offer", purpose: "Invite the visitor to book a shoreline hour." },
] as const;

const STANDALONE_SEAMS = [
  { from: "hero", to: "story" },
  { from: "story", to: "offer" },
] as const;

const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

function standaloneEnv(binDir: string, stubDir: string, work: string): NodeJS.ProcessEnv {
  const next: NodeJS.ProcessEnv = { ...process.env };
  delete next.HH_LIVE;
  delete next.NODE_PATH;
  delete next.NODE_TEST_CONTEXT;
  // The installed CLI is a user process. Cassette replay would skip the stubbed Grok CLI.
  next.HH_CASSETTE = "off";
  next.XAI_API_KEY = "";
  next.HH_E2E_PROJECT = work;
  next.HH_PROJECT_HOME = work;
  next.HH_PACK_STILLS = path.join(work, "stills");
  next.HH_PACK_PROJECT = path.join(work, "blueprint-project");
  if (typeof next.NODE_OPTIONS === "string") {
    const cleaned = next.NODE_OPTIONS.replaceAll("--experimental-strip-types", "").replace(/\s+/g, " ").trim();
    if (cleaned.length === 0) delete next.NODE_OPTIONS;
    else next.NODE_OPTIONS = cleaned;
  }
  const pathKey = Object.keys(next).find((name) => name.toUpperCase() === "PATH") ?? "PATH";
  const current = next[pathKey] ?? "";
  next[pathKey] = [stubDir, binDir, ...pathOutsideRepo(current)].join(path.delimiter);
  return next;
}

function repoRoot(): string {
  return path.resolve(cliRoot, "..", "..");
}

function pathOutsideRepo(pathValue: string): string[] {
  const root = repoRoot();
  return pathValue.split(path.delimiter).filter((part) => {
    if (part.length === 0) return false;
    const resolved = path.resolve(part);
    const rel = path.relative(root, resolved);
    return rel.startsWith("..") || path.isAbsolute(rel);
  });
}

function assertInstalledHh(binDir: string, prefix: string, env: NodeJS.ProcessEnv): void {
  const shim = process.platform === "win32" ? path.join(binDir, "hh.cmd") : path.join(binDir, "hh");
  assert.equal(existsSync(shim), true, "npm did not link the hh bin");
  const resolved = realpathSync(shim);
  const installedRoot = realpathSync(prefix);
  const rel = path.relative(installedRoot, resolved);
  assert.equal(rel.startsWith("..") || path.isAbsolute(rel), false, `hh resolved outside the install prefix: ${resolved}`);
  const pathKey = Object.keys(env).find((name) => name.toUpperCase() === "PATH") ?? "PATH";
  const search = env[pathKey] ?? "";
  for (const part of search.split(path.delimiter)) {
    if (part.length === 0) continue;
    const resolvedPart = path.resolve(part);
    const inside = path.relative(repoRoot(), resolvedPart);
    assert.equal(
      inside.startsWith("..") || path.isAbsolute(inside),
      true,
      `repo path stayed on the module search path: ${part}`,
    );
  }
}

function runHh(
  args: readonly string[],
  options: { cwd: string; env: NodeJS.ProcessEnv; timeout: number },
): RunResult {
  return runCommand("hh", args, options);
}

function drawStandaloneScenes(project: string, env: NodeJS.ProcessEnv, label: string): void {
  const drawn = runHh(
    ["imagine", "scenes", "generate", "--project", project, "--yes"],
    { cwd: project, env, timeout: 5 * 60 * 1000 },
  );
  assertCleanRun(label, drawn);
  assert.equal(drawn.status, 0, `${label} failed\n${drawn.stdout}\n${drawn.stderr}\n${drawn.error}`);
}

function approveStandaloneScene(project: string, env: NodeJS.ProcessEnv, sectionId: string): void {
  const candidateRel = `reference/scenes/${sectionId}/option-1.png`;
  const candidate = path.join(project, candidateRel);
  const sceneDir = path.join(project, "reference", "scenes", sectionId);
  const present = existsSync(sceneDir) ? readdirSync(sceneDir).join(", ") : "(missing directory)";
  assert.equal(existsSync(candidate), true, `missing drawn scene ${sectionId}; found ${present}`);
  const approved = runHh(
    ["imagine", "scenes", "approve", "--project", project, "--section", sectionId, "--file", candidateRel],
    { cwd: project, env, timeout: 60_000 },
  );
  assertCleanRun(`scene approve ${sectionId}`, approved);
  assert.equal(approved.status, 0, approved.stdout + approved.stderr + approved.error);
}

function assertCleanRun(label: string, result: RunResult): void {
  const text = `${result.stdout}\n${result.stderr}\n${result.error}`;
  assert.equal(text.includes("Cannot find module"), false, `${label} missed a shipped module\n${text}`);
  assert.equal(/Cannot find package|ERR_MODULE_NOT_FOUND/.test(text), false, `${label} missed a shipped file\n${text}`);
}

function compareDiagnostics(project: string, built: RunResult): string {
  const lines = [`build stdout:\n${built.stdout}`, `build stderr:\n${built.stderr}`];
  const logDir = path.join(project, ".hitchhiker", "logs");
  if (existsSync(logDir)) {
    for (const name of readdirSync(logDir).sort()) {
      if (!name.endsWith(".log")) continue;
      const body = readFileSync(path.join(logDir, name), "utf8");
      lines.push(`${name}:\n${body.slice(-4000)}`);
    }
  }
  return lines.join("\n");
}

function tokenFrom(html: string): string {
  const matched = /<meta name="hh-csrf" content="([0-9a-f]{64})"/.exec(html) ?? /name="csrf" value="([^"]+)"/.exec(html);
  assert.ok(matched?.[1], "csrf token");
  return matched[1];
}

function sessionFrom(html: string): string {
  const matched =
    /name="hh-project-session" content="([^"]+)"/.exec(html) ?? /name="projectSession" value="([^"]+)"/.exec(html);
  assert.ok(matched?.[1], "project session");
  return matched[1];
}

function standaloneBrief(): SiteBrief {
  const line = "The still-lake site helps a visitor book a shoreline hour.";
  return {
    goal: "Help a visitor book a shoreline hour beside the still lake.",
    visitor: "A first-time visitor who wants a quiet hour by the water.",
    action: "Book a shoreline hour from the offer section.",
    offer: "One shoreline hour, booked from the lake page.",
    vibe: "Still water, warm paper, and a deep green field.",
    references: "Owner JPEG of the lake edge, marked must appear.",
    exists: "No live site yet. The owner has one JPEG of the lake.",
    protected: "Never invent a phone number or a street address.",
    motion: "Quiet fades only. Motion score 3. Reduced motion hands over.",
    limits: "No 3D scene. No paid Imagine API. Words stay live HTML.",
    hosting: "A static folder on this computer.",
    pages: "Home.",
    features: "A visit note the owner can read.",
    maintainer: "The owner updates the visit note.",
    cadence: "Once a month.",
    languages: "English.",
    imagery: "Owner JPEG first. Blueprint stills stay visual truth.",
    budget: "Keep the first load small. Hero image budget stays under 200KB.",
    session: "One sitting on the desk.",
    logo: "A wordmark in live type.",
    palette: "Paper #f4f1ea, ink #1a1a1a, lake green #1f6b4a, sand #c4a574, moss #3d5c4a.",
    coverage: line,
  };
}

function standaloneDesign(): string {
  return [
    "---",
    "colors:",
    '  ink: "#1a1a1a"',
    '  paper: "#f4f1ea"',
    '  accent: "#1f6b4a"',
    '  sand: "#c4a574"',
    '  moss: "#3d5c4a"',
    "---",
    "",
    "## Overview",
    "",
    "A still-lake visit with live type on a paper panel. The page names one signature technique: a still-lake fade.",
    "",
    "## Brand idea",
    "",
    "Still water holds one quiet visit.",
    "",
    "## Colors",
    "",
    "Ink #1a1a1a on paper #f4f1ea, with lake green #1f6b4a, sand #c4a574, and moss #3d5c4a.",
    "",
    "## Typography",
    "",
    "Families: Fraunces and Instrument Sans.",
    "Ratio: 1.333 (perfect fourth).",
    "Type scale holds at 360, 390, 768, and 1440.",
    "",
    "## Layout",
    "",
    "A single column. Tap targets stay 44px. viewport-fit=cover and a safe-area inset.",
    "",
    "## Elevation",
    "",
    "A paper panel sits above the lake field.",
    "",
    "## Shapes",
    "",
    "A square paper panel.",
    "",
    "## Components",
    "",
    "One 44px button and a visit toggle.",
    "",
    "## Do's and Don'ts",
    "",
    "Keep the lake palette. No interaction is hover-only.",
    "",
    "## Image direction",
    "",
    "Owner photos come first. Generated stills may show the lake and may not show a stock scene.",
    "Hero image budget: 200KB.",
    "",
    "## Signature moments",
    "",
    "None locked yet.",
    "",
  ].join("\n");
}

function seedStandaloneProject(projectDir: string): void {
  const hitch = path.join(projectDir, ".hitchhiker");
  mkdirSync(hitch, { recursive: true });
  mkdirSync(path.join(hitch, "assets"), { recursive: true });
  mkdirSync(path.join(hitch, "prompts"), { recursive: true });
  const draft = standaloneBrief();
  const brief = renderSiteBrief(draft);
  writeFileSync(path.join(hitch, "SITE-BRIEF.md"), brief);
  writeFileSync(path.join(hitch, "sitemap.md"), "# Sitemap\n\n## Primary\n\n- Home at /\n  - Hero\n  - Story\n  - Offer\n", "utf8");
  writeFileSync(path.join(hitch, "wireframe.md"), "# Wireframe\n\n## Home\n\nHero, story, then offer.\n", "utf8");
  writeFileSync(path.join(projectDir, "DESIGN.md"), standaloneDesign(), "utf8");
  writeDesignExports(projectDir, standaloneDesign());
  writeFileSync(
    path.join(hitch, "directions.json"),
    `${JSON.stringify({
      pickedId: "dir-sample",
      directions: [
        {
          id: "dir-sample",
          name: "Still lake",
          description: "A quiet lake direction.",
          citationId: "sample",
          title: "Still lake",
          url: "https://example.com/still-lake",
          display: "Fraunces",
          body: "Instrument Sans",
          sectionOrder: ["hero", "story", "offer"],
          hue: "#1f6b4a",
        },
      ],
    })}\n`,
  );
  writeFileSync(
    path.join(hitch, "design-stages.json"),
    `${JSON.stringify({
      sitemap: "Approved.",
      wireframe: "Approved.",
      styleGuide: "Approved.",
      direction: "Approved.",
      prebuild: "Approved.",
      warningsAck: true,
    })}\n`,
  );
  writeFileSync(
    path.join(hitch, "brief-pending.json"),
    `${JSON.stringify({
      status: "approved",
      draft,
      buildStarted: false,
      planApproved: true,
      error: "",
      note: "",
      fallback: false,
    })}\n`,
  );
  writeFileSync(path.join(hitch, "assets", "media.json"), `${JSON.stringify({ api: false, browser: false })}\n`);
  const refs = path.join(projectDir, "reference", "refs");
  mkdirSync(refs, { recursive: true });
  for (let index = 0; index < 6; index += 1) {
    writeFileSync(path.join(refs, `shot-${index}.png`), PNG_1X1);
  }
  writeDesignLock(projectDir, "dir-sample");
  writeSectionLineup(projectDir, [...STANDALONE_SECTIONS]);
  approveRequiredSketches(projectDir, PNG_1X1);
  const planned = planFromBrief(brief);
  const all = planned.requirements.map((row) => row.id);
  if (all.length === 0) all.push(pageRequirementId("home"), featureRequirementId("contact-form"));
  writeFileSync(
    path.join(hitch, "prompts", "001.md"),
    ["# Set up the still-lake project", "", "## Task", "", `Requirements: ${all.join(", ")}`, "", "Write the static lake page.", ""].join(
      "\n",
    ),
    "utf8",
  );
  STANDALONE_SECTIONS.forEach((section, index) => {
    const id = String(index + 2).padStart(3, "0");
    writeFileSync(
      path.join(hitch, "prompts", `${id}.md`),
      [
        `# ${section.title}`,
        "",
        "## Task",
        "",
        `Requirements: ${pageRequirementId("home")}`,
        `Scene blueprint: reference/scenes/${section.id}/approved.png sha256:pending`,
        "",
        `Build the ${section.id} section as live HTML.`,
        "",
      ].join("\n"),
      "utf8",
    );
  });
}

function standaloneHtml(): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>Still lake visit</title>
  <link rel="stylesheet" href="./site.css">
</head>
<body>
  <a class="skip" href="#hero">Skip to the lake</a>
  <header>
    <nav aria-label="Lake sections">
      <a href="#hero">Hero</a>
      <a href="#story">Story</a>
      <a href="#offer">Offer</a>
      <button type="button" id="visit-toggle" aria-expanded="false" aria-controls="visit-panel">Visit hours</button>
    </nav>
    <p id="visit-panel" hidden>Shoreline hours stay open from morning until the last still light.</p>
  </header>
  <main>
    <section id="hero" data-section="hero" tabindex="-1">
      <div class="panel">
        <h1>Still water at the lake</h1>
        <p>A quiet first screen for the shoreline visit, with live type and a paper panel.</p>
        <img data-poster src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGOQz/YCAAGBANUMoEQhAAAAAElFTkSuQmCC" alt="Still water at the lake" width="320" height="180">
        <p><a class="cta" data-primary href="#offer">Book a shoreline hour</a></p>
      </div>
      <div class="swatches" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div>
    </section>
    <section id="story" data-section="story">
      <div class="panel">
        <h2>The path keeps the same light</h2>
        <p>Walk the quiet path beside the lake and keep the copy readable on a phone.</p>
      </div>
      <div class="swatches" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div>
    </section>
    <section id="offer" data-section="offer">
      <div class="panel">
        <h2>Book a shoreline hour</h2>
        <p>Choose a still hour by the water. The words stay in the page, not in a picture.</p>
      </div>
      <div class="swatches" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div>
    </section>
  </main>
  <footer>Shoreline hours stay on the page.</footer>
  <script src="./site.js"></script>
</body>
</html>
`;
}

function standaloneCss(): string {
  return `html, body { margin: 0; background: #f4f1ea; color: #1a1a1a; font-family: Georgia, serif; font-size: 16px; }
*, *::before, *::after { box-sizing: border-box; }
:focus-visible { outline: 3px solid #1a1a1a; outline-offset: -2px; }
button { font: inherit; border: 1px solid transparent; background: transparent; color: inherit; }
.skip { position: absolute; left: 8px; top: 8px; transform: translateY(-150%); min-width: 44px; min-height: 44px; max-width: calc(100% - 16px); padding: 0 12px; background: #f4f1ea; color: #1a1a1a; }
.skip:focus { transform: none; }
header { padding: 12px 16px; }
nav { display: flex; flex-wrap: wrap; gap: 8px; max-width: 100%; }
nav a, button, a.cta { display: inline-flex; align-items: center; justify-content: center; min-width: 44px; min-height: 44px; max-width: 100%; padding: 0 12px; white-space: normal; }
a.cta { color: inherit; }
img[data-poster] { display: block; width: 320px; max-width: 100%; height: 180px; margin-top: 16px; background: #1f6b4a; object-fit: cover; }
footer { padding: 16px; overflow-wrap: anywhere; }
section { min-height: 100vh; padding: 32px 20px; box-sizing: border-box; max-width: 100%; }
#hero, #story, #offer { background: #1f6b4a; color: #f4f1ea; }
.panel { max-width: min(36rem, 100%); padding: 24px; background: #f4f1ea; color: #1a1a1a; }
h1, h2 { margin: 0 0 12px; line-height: 1.2; overflow-wrap: anywhere; }
p { margin: 0; max-width: min(38rem, 100%); line-height: 1.5; overflow-wrap: anywhere; }
.swatches { display: flex; gap: 12px; margin-top: 28px; }
.swatches i { display: block; flex: 1; height: 96px; }
.swatches i:nth-child(1) { background: #1a1a1a; }
.swatches i:nth-child(2) { background: #f4f1ea; }
.swatches i:nth-child(3) { background: #1f6b4a; }
.swatches i:nth-child(4) { background: #c4a574; }
.swatches i:nth-child(5) { background: #3d5c4a; }
@media (max-width: 767px) {
  section { min-height: 70vh; padding-left: 12px; padding-right: 12px; }
  header { padding-left: 12px; padding-right: 12px; }
  .swatches { flex-wrap: wrap; }
  .swatches i { flex: 1 1 40%; height: 72px; min-width: 0; }
  #hero { padding-top: 16px; padding-bottom: 16px; }
  #hero .panel { padding: 16px; }
  #hero img[data-poster] { width: 140px; height: 78px; margin-top: 8px; }
  #hero .swatches { margin-top: 12px; }
  #hero .swatches i { height: 28px; }
}
@media (max-height: 500px) {
  section { padding-top: 16px; padding-bottom: 16px; }
  img[data-poster] { width: 160px; height: 90px; margin-top: 8px; }
}
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation: none !important; transition: none !important; scroll-behavior: auto !important; }
}
`;
}

function standaloneJs(): string {
  return `const toggle = document.getElementById("visit-toggle");
const panel = document.getElementById("visit-panel");
if (toggle && panel) {
  const setOpen = (open) => {
    toggle.setAttribute("aria-expanded", open ? "true" : "false");
    panel.hidden = !open;
  };
  toggle.addEventListener("click", () => setOpen(toggle.getAttribute("aria-expanded") !== "true"));
}
`;
}

async function writeStandaloneStills(prefix: string, projectDir: string, stillDir: string): Promise<void> {
  const dist = path.join(projectDir, "dist");
  mkdirSync(dist, { recursive: true });
  writeFileSync(path.join(dist, "index.html"), standaloneHtml(), "utf8");
  writeFileSync(path.join(dist, "site.css"), standaloneCss(), "utf8");
  writeFileSync(path.join(dist, "site.js"), standaloneJs(), "utf8");
  const preview = await serveFolder(dist);
  let compare: {
    beginCompareRun: () => Promise<void>;
    endCompareRun: () => Promise<void>;
    shootBuiltView: (req: {
      url: string;
      viewport: { width: number; height: number };
      fullPage: boolean;
      out: string;
      timeoutMs: number;
      sectionId?: string;
    }) => Promise<{ width: number; height: number; file: string }>;
  } | null = null;
  try {
    const compareFile = path.join(
      prefix,
      "node_modules",
      "hitchhikers-guide",
      "dist",
      "shipped",
      "packages",
      "qa",
      "src",
      "comp-compare.js",
    );
    assert.equal(existsSync(compareFile), true, `installed package is missing ${compareFile}`);
    compare = (await import(pathToFileURL(compareFile).href)) as NonNullable<typeof compare>;
    await compare.beginCompareRun();
    for (const section of STANDALONE_SECTIONS) {
      await compare.shootBuiltView({
        url: preview.url,
        viewport: { width: 1440, height: 900 },
        fullPage: false,
        out: path.join(stillDir, `${section.id}.png`),
        timeoutMs: 20_000,
        sectionId: section.id,
      });
    }
  } finally {
    if (compare !== null) await compare.endCompareRun();
    await preview.close();
    removeTempDir(dist);
  }
}

function serveFolder(dir: string): Promise<{ url: string; close: () => Promise<void> }> {
  const server = createHttpServer((req, res) => {
    const raw = req.url === undefined || req.url === "/" ? "/index.html" : (req.url.split("?")[0] ?? "/index.html");
    const file = path.resolve(dir, raw.replace(/^\/+/, ""));
    const rel = path.relative(dir, file);
    if (rel.startsWith("..") || path.isAbsolute(rel)) {
      res.writeHead(403);
      res.end();
      return;
    }
    try {
      const bytes = readFileSync(file);
      const ext = path.extname(file);
      const type = ext === ".css" ? "text/css" : ext === ".js" ? "text/javascript" : "text/html; charset=utf-8";
      res.writeHead(200, { "content-type": type });
      res.end(bytes);
    } catch {
      res.writeHead(404);
      res.end();
    }
  });
  return new Promise((resolve, reject) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") {
        reject(new Error("The still preview did not bind."));
        return;
      }
      resolve({
        url: `http://127.0.0.1:${address.port}/`,
        close: () =>
          new Promise((done, fail) => {
            server.close((error) => (error ? fail(error) : done()));
          }),
      });
    });
  });
}

async function postMultipart(
  url: string,
  session: string,
  filename: string,
  mime: string,
  bytes: Buffer,
): Promise<{ status: number; body: string }> {
  const boundary = "hhpack033boundary";
  const chunks = [
    `--${boundary}\r\nContent-Disposition: form-data; name="projectSession"\r\n\r\n${session}\r\n`,
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${mime}\r\n\r\n`,
  ];
  const body = Buffer.concat([
    Buffer.from(chunks[0] ?? "", "utf8"),
    Buffer.from(chunks[1] ?? "", "utf8"),
    bytes,
    Buffer.from(`\r\n--${boundary}--\r\n`, "utf8"),
  ]);
  const response = await fetch(url, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
    body,
    signal: AbortSignal.timeout(60_000),
  });
  return { status: response.status, body: await response.text() };
}

function writeGrokStub(stubDir: string, stillDir: string, projectDir: string): void {
  writeFileSync(path.join(stubDir, "package.json"), "{\"type\":\"module\"}\n", "utf8");
  const stub = path.join(stubDir, "stub.mjs");
  writeFileSync(stub, grokStubSource(stillDir, projectDir), "utf8");
  if (process.platform === "win32") {
    writeFileSync(path.join(stubDir, "grok.cmd"), `@echo off\r\n"${process.execPath}" "${stub}" %*\r\n`, "utf8");
    return;
  }
  writeFileSync(path.join(stubDir, "grok"), "#!/usr/bin/env node\nimport \"./stub.mjs\";\n", { encoding: "utf8", mode: 0o755 });
}

function grokStubSource(stillDir: string, projectDir: string): string {
  return `import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
const args = process.argv.slice(2);
const stillDir = ${JSON.stringify(stillDir)};
const projectDir = ${JSON.stringify(projectDir)};
function say(text) { process.stdout.write(text + "\\n"); }
if (args[0] === "--version") { say("grok 0.0.0-test"); process.exit(0); }
if (args[0] === "--help") {
  say("-s, --session-id <UUID>");
  say("Use a UUID for a new session.");
  say("--prompt-file --prompt-json --output-format --json-schema -m --model --effort --reasoning-effort");
  say("--no-auto-update --no-alt-screen --permission-mode --tools --max-turns --cwd");
  say("--auth-status  Show whether you are signed in.");
  process.exit(0);
}
if (args[0] === "--auth-status") { say("Signed in"); process.exit(0); }
const promptAt = args.indexOf("--prompt-file");
const promptFile = promptAt >= 0 ? args[promptAt + 1] : "";
const text = typeof promptFile === "string" && promptFile !== "" && existsSync(promptFile) ? readFileSync(promptFile, "utf8") : "";
const imageDest = /Save the image bytes to (.+)/.exec(text)?.[1]?.trim() ?? "";
const videoDest = /Save the video bytes to (.+)/.exec(text)?.[1]?.trim() ?? "";
if (imageDest !== "") {
  mkdirSync(path.dirname(imageDest), { recursive: true });
  writeFileSync(imageDest, stillFor(text));
  process.exit(0);
}
if (videoDest !== "") {
  mkdirSync(path.dirname(videoDest), { recursive: true });
  writeFileSync(videoDest, Buffer.from("ftypisom-pack-clip"));
  process.exit(0);
}
if (args.includes("streaming-json") || args.includes("--cwd")) {
  writeBuiltSite();
  say(JSON.stringify({ type: "result", result: "built" }));
  process.exit(0);
}
if (/Review the first screen|hero-review|"verdict"/.test(text)) {
  say(JSON.stringify({ verdict: "ship", findings: [] }));
  process.exit(0);
}
say(JSON.stringify({ faults: [] }));
process.exit(0);
function stillFor(prompt) {
  const title = /Section:\\s*([A-Za-z0-9-]+)/.exec(prompt)?.[1]?.toLowerCase() ?? "";
  const id = title === "story" || title === "offer" || title === "hero" ? title : /\\bstory\\b/i.test(prompt) ? "story" : /\\boffer\\b/i.test(prompt) ? "offer" : "hero";
  const file = path.join(stillDir, id + ".png");
  if (existsSync(file)) return readFileSync(file);
  return Buffer.from(${JSON.stringify(PNG_1X1.toString("base64"))}, "base64");
}
function writeBuiltSite() {
  const dist = path.join(projectDir, "dist");
  mkdirSync(dist, { recursive: true });
  writeFileSync(path.join(dist, "index.html"), ${JSON.stringify(standaloneHtml())});
  writeFileSync(path.join(dist, "site.css"), ${JSON.stringify(standaloneCss())});
  writeFileSync(path.join(dist, "site.js"), ${JSON.stringify(standaloneJs())});
  writeFileSync(path.join(projectDir, "index.html"), ${JSON.stringify(standaloneHtml())});
}
`;
}

