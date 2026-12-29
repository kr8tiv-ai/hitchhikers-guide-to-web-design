/**
 * Spec 036b orchestrator. Scene specs, clean plates, two-way motion, and lighting
 * become Spec 029 checks and repair targets. Pass 4 reads the Spec 036a site-design report.
 */

import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  ensureSceneSpecs,
  readSceneReviewReport,
  readSceneSpec,
  readSectionLineup,
  recheckLessons,
  repairTargetsFromChecks,
  verifySceneSpecs,
  writeReviewProtocol,
  defaultReviewProtocol,
  type SceneReviewCheck,
  type SceneReviewReport,
  type SceneSpec,
} from "@hitchhiker/engine";
import { checkCleanPlate } from "./clean-plate.ts";
import { extractFrames, ffmpegOnPath } from "./comp-compare.ts";
import { estimateKeyLight, judgeFrameSeparation, judgeKeyLight, judgeLightingSwitch, samplesByViewport } from "./lighting-review.ts";
import { reviewRouteMotion } from "./motion-review.ts";

export interface SceneReviewRequest {
  projectDir: string;
  url: string;
  route: string;
  revision: string;
  outputDigest: string;
  ffmpeg?: () => Promise<boolean>;
}

function posix(rel: string): string {
  return rel.replaceAll("\\", "/");
}

function check(partial: Partial<SceneReviewCheck> & Pick<SceneReviewCheck, "ruleId" | "status" | "sectionId">): SceneReviewCheck {
  return {
    required: true,
    applicable: true,
    revision: "",
    outputDigest: "",
    route: "/",
    viewport: "1440x900",
    dimension: "composition",
    reason: "",
    evidence: "",
    measured: "",
    expected: "",
    fix: "",
    blocking: partial.status === "fail" || partial.status === "skipped",
    ...partial,
  };
}

function walkFiles(root: string, found: string[]): void {
  if (!existsSync(root)) return;
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const next = path.join(root, entry.name);
    if (entry.isDirectory()) walkFiles(next, found);
    else found.push(next);
  }
}

function listPlates(projectDir: string): string[] {
  const roots = [
    path.join(projectDir, "assets", "production"),
    path.join(projectDir, "dist"),
    path.join(projectDir, "reference", "transitions"),
    path.join(projectDir, "reference", "scenes"),
  ];
  const found: string[] = [];
  for (const root of roots) walkFiles(root, found);
  return found.filter((file) => {
    const name = path.basename(file);
    if (!/\.(png|jpe?g|webp|mp4|webm)$/i.test(name)) return false;
    if (/approved\./i.test(name) && !/reference[\\/]transitions/i.test(file)) return false;
    return /plate|ambient|background|poster|transition|clip/i.test(name) || /reference[\\/]transitions/i.test(file);
  });
}

/** Seam clips live under reference/transitions/<from>-<to>/. The from section owns the check. */
export function plateOwnerSection(file: string, fallback: string): string {
  const normalized = file.replaceAll("\\", "/");
  const seam = /(?:^|\/)reference\/transitions\/([^/]+)\//.exec(normalized);
  const seamName = seam?.[1] ?? "";
  if (seamName !== "") {
    const from = seamName.split("-")[0] ?? "";
    if (from !== "") return from;
  }
  const base = path.basename(file).replace(/\.[^.]+$/, "");
  const head = base.split("-")[0] ?? "";
  return head === "" ? fallback : head;
}

function routeSlug(route: string): string {
  const trimmed = route.replace(/^\/+|\/+$/g, "");
  return trimmed === "" ? "home" : trimmed.replaceAll("/", "-");
}

function specsForRoute(projectDir: string, route: string): SceneSpec[] {
  const slug = routeSlug(route);
  const lineup = readSectionLineup(projectDir);
  const specs: SceneSpec[] = [];
  for (const section of lineup) {
    const spec = readSceneSpec(projectDir, slug, section.id) ?? readSceneSpec(projectDir, "home", section.id);
    if (spec !== null) specs.push(spec);
  }
  return specs;
}

function sampleProgress(file: string): number {
  return Number(/fwd-([0-9.]+)\.png$/.exec(file)?.[1] ?? "0");
}


export async function plateFrames(
  plate: string,
  evidenceDir: string,
  ffmpeg: () => Promise<boolean>,
): Promise<{ frames: string[]; skipped: string }> {
  if (/\.png$/i.test(plate)) return { frames: [plate], skipped: "" };
  if (!(await ffmpeg())) {
    return { frames: [], skipped: "ffmpeg is missing. Plate frames cannot be sampled." };
  }
  mkdirSync(evidenceDir, { recursive: true });
  if (/\.(mp4|webm)$/i.test(plate)) {
    const frames = await extractFrames(plate, path.join(evidenceDir, `${path.basename(plate)}-frames`), 4);
    return { frames, skipped: "" };
  }
  const still = path.join(evidenceDir, `${path.basename(plate, path.extname(plate))}.png`);
  const { execFile } = await import("node:child_process");
  const { promisify } = await import("node:util");
  await promisify(execFile)("ffmpeg", ["-y", "-i", plate, "-frames:v", "1", still], { timeout: 30_000 });
  return { frames: [still], skipped: "" };
}

export async function runSceneReview(req: SceneReviewRequest): Promise<SceneReviewReport> {
  ensureSceneSpecs(req.projectDir, { revision: req.revision });
  const verified = verifySceneSpecs(req.projectDir);
  const checks: SceneReviewCheck[] = [];
  const stamp = (item: SceneReviewCheck): SceneReviewCheck => ({
    ...item,
    revision: req.revision,
    outputDigest: req.outputDigest,
    route: req.route,
  });
  const ffmpeg = req.ffmpeg ?? ffmpegOnPath;
  const specs = specsForRoute(req.projectDir, req.route);
  const firstSection = specs[0]?.sectionId ?? "hero";

  if (!verified.ok) {
    checks.push(
      stamp(
        check({
          ruleId: "scene.spec",
          status: "fail",
          sectionId: firstSection,
          reason: verified.reason,
          expected: "Each scene spec matches the current approved reference.",
          fix: "Rewrite the scene spec from the approved reference.",
          dimension: "composition",
        }),
      ),
    );
  } else {
    checks.push(
      stamp(
        check({
          ruleId: "scene.spec",
          status: "pass",
          sectionId: firstSection,
          blocking: false,
          dimension: "composition",
        }),
      ),
    );
  }

  const evidenceRoot = path.join(req.projectDir, ".hitchhiker", "qa", "scenes", req.revision);
  mkdirSync(evidenceRoot, { recursive: true });
  const plates = listPlates(req.projectDir);
  if (plates.length === 0) {
    checks.push(
      stamp(
        check({
          ruleId: "plate.baked-text",
          status: "not-applicable",
          applicable: false,
          blocking: false,
          sectionId: firstSection,
          reason: "No background plate files were found.",
          dimension: "composition",
        }),
      ),
    );
  } else {
    for (const plate of plates) {
      const sectionId = plateOwnerSection(plate, firstSection);
      const spec = readSceneSpec(req.projectDir, routeSlug(req.route), sectionId) ?? readSceneSpec(req.projectDir, "home", sectionId);
      const crop = spec?.reference.path ?? "";
      const cropAbs = crop === "" ? "" : path.join(req.projectDir, crop);
      const sampled = await plateFrames(plate, path.join(evidenceRoot, sectionId), ffmpeg);
      if (sampled.skipped !== "") {
        checks.push(
          stamp(
            check({
              ruleId: "plate.baked-text",
              status: "skipped",
              sectionId,
              reason: sampled.skipped,
              expected: "A clean plate with no baked text, UI, or duplicate subject.",
              fix: "Install ffmpeg and recheck the plate frames.",
              dimension: "composition",
            }),
          ),
        );
        continue;
      }
      for (const frame of sampled.frames) {
        const result = await checkCleanPlate({
          plate: frame,
          evidenceDir: path.join(evidenceRoot, sectionId),
          ...(cropAbs !== "" && existsSync(cropAbs) && cropAbs !== plate && /\.png$/i.test(cropAbs)
            ? { subjectCrop: cropAbs }
            : {}),
        });
        checks.push(
          stamp(
            check({
              ruleId: result.findings.some((item) => item.kind === "subject")
                ? "plate.duplicate-subject"
                : result.findings.some((item) => item.kind === "card")
                  ? "plate.baked-card"
                  : "plate.baked-text",
              status: result.status === "warn" ? "warn" : result.status,
              blocking: result.blocking,
              sectionId,
              reason: result.reason,
              evidence: result.evidence === "" ? "" : posix(path.relative(req.projectDir, result.evidence)),
              measured: String(result.textScore),
              expected: "A clean plate with no baked text, UI, or duplicate subject.",
              fix: /reference[\\/]transitions/i.test(plate)
                ? "Import a hand-made transition clip for this seam. The signed-in Grok CLI cannot pin a last frame."
                : "Regenerate the plate with no interface, no text, no letters, no logos, and no duplicate subject.",
              dimension: "composition",
            }),
          ),
        );
      }
    }
  }

  const motionDir = path.join(req.projectDir, ".hitchhiker", "qa", "review", req.revision);
  mkdirSync(motionDir, { recursive: true });
  const transitions = specs.flatMap((spec) =>
    spec.transitions.map((item) => ({ start: item.start, end: item.end, kind: item.kind })),
  );
  const sceneMoves = specs.some((spec) => spec.drivers.some((driver) => driver.kind === "scroll" || driver.kind === "time"));
  const motion = await reviewRouteMotion({
    url: req.url,
    route: req.route,
    revision: req.revision,
    outDir: motionDir,
    ffmpeg,
    sceneMoves,
    ...(transitions.length === 0 ? {} : { transitions }),
  });
  checks.push(
    stamp(
      check({
        ruleId: "motion.recording",
        status: motion.status === "skipped" ? "skipped" : motion.forward === undefined || motion.reverse === undefined ? "fail" : "pass",
        blocking: motion.status === "skipped" || motion.forward === undefined || motion.reverse === undefined,
        sectionId: firstSection,
        reason: motion.reason,
        evidence: motion.forward === undefined ? "" : posix(path.relative(req.projectDir, motion.forward)),
        expected: "Forward and reverse recordings of the route.",
        fix: "Record the route in both scroll directions.",
        dimension: "motion",
      }),
    ),
  );
  if (motion.status === "fail" && motion.reversibility === undefined && /captured/i.test(motion.reason)) {
    checks.push(
      stamp(
        check({
          ruleId: "motion.transition-sample",
          status: "fail",
          sectionId: firstSection,
          reason: motion.reason,
          expected: "Frames just before, at, and just after every transition.",
          fix: "Capture the transition frames at desktop and phone widths. If the clip misses the last frame, import a hand-made transition clip. The signed-in Grok CLI cannot pin a last frame.",
          dimension: "motion",
        }),
      ),
    );
  }
  if (motion.reversibility !== undefined) {
    checks.push(
      stamp(
        check({
          ruleId: "motion.reversibility",
          status: motion.reversibility.status,
          blocking: motion.reversibility.blocking,
          sectionId: firstSection,
          reason: motion.reversibility.reason,
          measured: String(motion.reversibility.delta),
          expected: "Equal progress shows the same pose.",
          fix: "Make the reverse scroll land on the same pose as the forward scroll. If a seam clip cannot hold its last frame, import a hand-made transition clip.",
          dimension: "motion",
        }),
      ),
    );
  }
  if (motion.fades !== undefined) {
    checks.push(
      stamp(
        check({
          ruleId: "motion.fade-on-screen",
          status: motion.fades.status,
          blocking: motion.fades.blocking,
          sectionId: firstSection,
          reason: motion.fades.reason,
          expected: "The subject leaves by camera move or occlusion.",
          fix: "Move the camera or cover the subject instead of fading it on screen.",
          dimension: "motion",
        }),
      ),
    );
  }
  if (motion.deadScroll !== undefined) {
    checks.push(
      stamp(
        check({
          ruleId: "motion.dead-scroll",
          status: motion.deadScroll.status,
          blocking: motion.deadScroll.blocking,
          sectionId: firstSection,
          reason: motion.deadScroll.reason,
          measured: String(motion.deadScroll.deadViewports),
          expected: "Scroll changes the rendered frame while the scene is meant to move.",
          fix: "Shorten the pinned stretch or keep the scene changing through it.",
          dimension: "motion",
        }),
      ),
    );
  }

  const sample = motion.samples?.[0];
  if (sample !== undefined && existsSync(sample)) {
    const lighting = judgeFrameSeparation(sample, true);
    checks.push(
      stamp(
        check({
          ruleId: "lighting.separation",
          status: lighting.status,
          blocking: lighting.blocking,
          sectionId: firstSection,
          reason: lighting.reason,
          measured: String(lighting.measured),
          expected: String(lighting.expected),
          fix: "Separate the subject from the background with light or value.",
          dimension: "lighting",
          evidence: posix(path.relative(req.projectDir, sample)),
        }),
      ),
    );
    const grouped = samplesByViewport(motion.samples ?? []);
    for (const [viewport, ordered] of grouped) {
      const closeFrames: string[] = [];
    for (let index = 0; index < ordered.length; index += 1) {
      const current = ordered[index];
      const previous = ordered[index - 1];
      if (current === undefined) continue;
      if (previous === undefined || Math.abs(sampleProgress(current) - sampleProgress(previous)) <= 0.05) {
        if (previous !== undefined && closeFrames[closeFrames.length - 1] !== previous) closeFrames.push(previous);
        closeFrames.push(current);
      }
    }
    if (closeFrames.length >= 2) {
      const switched = judgeLightingSwitch({ frames: closeFrames, deliberateCut: false });
      checks.push(
        stamp(
          check({
            ruleId: "lighting.switch",
            status: switched.status,
            blocking: switched.blocking,
            sectionId: firstSection,
            viewport,
            reason: switched.reason,
            measured: String(switched.measured),
            expected: String(switched.expected),
            fix: "Blend light intensity and colour temperature across the transition.",
            dimension: "lighting",
          }),
        ),
      );
    }
    if (ordered.length >= 2) {
      const previous = estimateKeyLight(ordered[0] ?? sample);
      const current = estimateKeyLight(ordered[ordered.length - 1] ?? sample);
      const declared = specs[0]?.lightDirection ?? { azimuth: 315, elevation: 45 };
      const motivated = specs.some((spec) => spec.transitions.some((item) => /cut|motivated/i.test(item.kind)));
      const key = judgeKeyLight({
        previous,
        current,
        declared: { azimuth: declared.azimuth, elevation: declared.elevation },
        motivatedChange: motivated,
      });
      checks.push(
        stamp(
          check({
            ruleId: "lighting.key",
            status: key.status,
            blocking: key.blocking,
            sectionId: firstSection,
            viewport,
            reason: key.reason,
            measured: String(key.measured),
            expected: String(key.expected),
            fix: "Keep the key light consistent unless the scene spec declares a motivated change.",
            dimension: "lighting",
          }),
        ),
      );
    }
    }
  } else {
    checks.push(
      stamp(
        check({
          ruleId: "lighting.separation",
          status: motion.status === "skipped" ? "skipped" : "not-applicable",
          applicable: motion.status !== "skipped",
          blocking: motion.status === "skipped",
          sectionId: firstSection,
          reason: motion.status === "skipped" ? motion.reason : "No sampled frame was available for lighting.",
          dimension: "lighting",
        }),
      ),
    );
  }

  const lessonHits = recheckLessons(
    req.projectDir,
    checks.map((item) => ({
      route: item.route,
      sectionId: item.sectionId,
      ruleId: item.ruleId,
      status: item.status,
    })),
  );
  for (const hit of lessonHits) {
    checks.push(
      stamp(
        check({
          ruleId: hit.ruleId,
          status: "fail",
          blocking: hit.blocking,
          sectionId: firstSection,
          reason: hit.reason,
          expected: "A previously fixed defect stays fixed.",
          fix: "Repair the returning defect in this section only.",
          dimension: "motion",
        }),
      ),
    );
  }

  const previous = readSceneReviewReport(req.projectDir);
  const kept =
    previous !== null && previous.revision === req.revision && previous.outputDigest === req.outputDigest
      ? previous.checks.filter((item) => item.route !== req.route)
      : [];
  const merged = [...kept, ...checks];
  const report: SceneReviewReport = {
    revision: req.revision,
    outputDigest: req.outputDigest,
    checks: merged,
  };
  const reportFile = path.join(req.projectDir, ".hitchhiker", "qa", "scene-review.json");
  mkdirSync(path.dirname(reportFile), { recursive: true });
  writeFileSync(reportFile, `${JSON.stringify({ ...report, targets: repairTargetsFromChecks(merged) }, null, 2)}\n`, "utf8");

  const protocol = defaultReviewProtocol(req.revision, sceneMoves);
  if (motion.forward !== undefined) protocol.recordings.forward = posix(path.relative(req.projectDir, motion.forward));
  if (motion.reverse !== undefined) protocol.recordings.reverse = posix(path.relative(req.projectDir, motion.reverse));
  protocol.passes.movement = {
    status: motion.status === "skipped" ? "skipped" : motion.status === "fail" ? "fail" : "pending",
    reason: motion.reason === "" ? "Confirm the movement reads before polish." : motion.reason,
  };
  protocol.passes.composition = {
    status: verified.ok ? "pending" : "fail",
    reason: verified.ok
      ? "Compare the built scene with the approved reference."
      : verified.reason,
  };
  writeReviewProtocol(req.projectDir, protocol);
  return report;
}
