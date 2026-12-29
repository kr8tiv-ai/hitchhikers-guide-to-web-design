/**
 * V1 review acceptance: design journey, approved build inputs, safe corrections,
 * farmers-and-expats routing, and honest gallery/logo/section feedback.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  adaptiveOffer,
  applyAnswerCorrection,
  applyFlowChoice,
  approvePhase,
  beginSectionDesign,
  canStartPhase,
  chooseTransition,
  compileApprovedBuildInputs,
  continueTailored,
  dealTailored,
  deterministicBrief,
  emptyFlow,
  emptyTailored,
  finishPendingJob,
  loadFacts,
  loadGallery,
  loadTree,
  moreSectionOptions,
  openInterview,
  pickSectionOption,
  readFlow,
  readPendingJobs,
  readProjectRevision,
  readSectionFlow,
  readSiteBrief,
  readTailored,
  readyForBuild,
  recordPendingJob,
  recordTailoredReaction,
  renderApprovedMarkdown,
  renderApprovedPreview,
  skipTailored,
  startApprovedFlowBuild,
  startSectionChoice,
  toggleSection,
  useUploadedLogo,
  writeFlow,
  writeTailored,
  approvedRevisionDigest,
} from "../src/index.ts";
import { removeTempDir } from "./remove-temp.ts";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const treeFile = path.join(repoRoot, "interview", "tree.yaml");
const packFile = path.join(repoRoot, "packages", "knowledge", "galleries", "curated.json");

const FARM_ANSWERS = [
  { id: "Q-01", value: "Finca Directa", status: "ANSWERED" },
  { id: "Q-02", value: "A farmland listing marketplace for farmers and expats.", status: "ANSWERED" },
  { id: "Q-05", value: "Farmers and expats", status: "ANSWERED" },
  { id: "Q-09", value: "Home, Listings, Contact", status: "ANSWERED" },
  { id: "Q-10", value: "Listings, search and filters", status: "ANSWERED" },
];

function project(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-v1-"));
  mkdirSync(path.join(dir, ".hitchhiker"), { recursive: true });
  writeFileSync(path.join(dir, ".hitchhiker", "interview.json"), `${JSON.stringify(FARM_ANSWERS)}\n`);
  writeFileSync(
    path.join(dir, ".hitchhiker", "SITE-BRIEF.md"),
    "# Site Brief\n\n## Pages\n\nHome, Listings, Contact\n\n## Logo\n\nNo logo yet.\n\n## Limits\n\nDo not invent contact details.\n",
  );
  return dir;
}

function designAll(dir: string, openingIndex = 0, transition: "gentle-fade" | "slide-up" = "gentle-fade"): void {
  startSectionChoice(dir, FARM_ANSWERS, "Finca Directa");
  let state = beginSectionDesign(dir, "Finca Directa");
  const included = state.sections.filter((section) => section.included);
  for (let index = 0; index < included.length; index += 1) {
    state = readSectionFlow(dir);
    const option = state.options[index === 0 ? openingIndex : 0];
    assert.ok(option);
    pickSectionOption(dir, option.id);
    if (index < included.length - 1) chooseTransition(dir, transition, false);
    if (index < included.length - 1) beginSectionDesign(dir, "Finca Directa");
  }
}

test("the last section pick stays ready for Build after reload", () => {
  const dir = project();
  try {
    designAll(dir);
    const state = readSectionFlow(dir);
    assert.equal(readyForBuild(state), true);
    assert.ok(state.options.length > 0);
    const again = readSectionFlow(dir);
    assert.equal(readyForBuild(again), true);
    const job = startApprovedFlowBuild(dir);
    assert.ok(job.jobId.startsWith("flow-"));
    const preview = readFileSync(path.join(dir, ".hitchhiker", "approved-preview", "index.html"), "utf8");
    assert.match(preview, /data-hero="1"/);
  } finally {
    removeTempDir(dir);
  }
});

test("a one-section page and a deselected section can both reach Build", () => {
  const dir = project();
  try {
    startSectionChoice(dir, FARM_ANSWERS, "Finca Directa");
    for (const section of readSectionFlow(dir).sections) {
      if (section.id !== "opening") toggleSection(dir, section.id, false);
    }
    const designed = beginSectionDesign(dir, "Finca Directa");
    pickSectionOption(dir, designed.options[0]?.id ?? "");
    assert.equal(readyForBuild(readSectionFlow(dir)), true);
  } finally {
    removeTempDir(dir);
  }

  const many = project();
  try {
    startSectionChoice(many, FARM_ANSWERS, "Finca Directa");
    toggleSection(many, "about", false);
    designAll(many);
    const state = readSectionFlow(many);
    assert.equal(state.sections.find((section) => section.id === "about")?.included, false);
    assert.equal(readyForBuild(state), true);
    assert.equal(state.picks.some((pick) => pick.sectionId === "about"), false);
  } finally {
    removeTempDir(many);
  }
});

test("Build refuses to start before every included section and seam is chosen", () => {
  const dir = project();
  try {
    startSectionChoice(dir, FARM_ANSWERS, "Finca Directa");
    beginSectionDesign(dir, "Finca Directa");
    assert.throws(() => startApprovedFlowBuild(dir), /Every included section/);
  } finally {
    removeTempDir(dir);
  }
});

test("swapping the opening design, logo bytes, or a transition changes the revision and the preview", () => {
  const dir = project();
  try {
    designAll(dir, 0, "gentle-fade");
    useUploadedLogo(dir, "mark.svg", Buffer.from("<svg xmlns=\"http://www.w3.org/2000/svg\"><text>One</text></svg>"));
    const first = compileApprovedBuildInputs(dir);
    const firstDigest = approvedRevisionDigest(dir);
    const firstPreview = renderApprovedPreview(dir);
    const footer = first.sections.find((section) => section.id === "footer");
    const opening = first.sections.find((section) => section.id === "opening");
    assert.ok(footer && opening);
    assert.match(renderApprovedMarkdown(first), /Home, Listings, Contact/);
    assert.equal(first.routes.includes("footer-1-a"), false);
    assert.equal(first.media.source, "photos");
    assert.equal(first.capabilities.capabilities.includes("listings"), true);
    assert.equal(first.capabilities.needed, false);

    const state = readSectionFlow(dir);
    const openingPick = state.picks.find((pick) => pick.sectionId === "opening");
    assert.ok(openingPick);
    const other = `opening-1-b`;
    writeFileSync(
      path.join(dir, ".hitchhiker", "section-design.json"),
      `${JSON.stringify({
        ...state,
        picks: state.picks.map((pick) => (pick.sectionId === "opening" ? { ...pick, optionId: other, title: "B · Words and coast" } : pick)),
      }, null, 2)}\n`,
    );
    beginSectionDesign(dir, "Finca Directa");
    const designed = readSectionFlow(dir);
    const alt = designed.options.find((option) => option.letter === "B") ?? designed.options[1];
    assert.ok(alt);
    writeFileSync(
      path.join(dir, ".hitchhiker", "section-design.json"),
      `${JSON.stringify({
        ...readSectionFlow(dir),
        picks: readSectionFlow(dir).picks.map((pick) =>
          pick.sectionId === "opening" ? { ...pick, optionId: alt.id, title: alt.title } : pick,
        ),
        index: 0,
      }, null, 2)}\n`,
    );
    const swapped = compileApprovedBuildInputs(dir);
    const swappedPreview = renderApprovedPreview(dir);
    assert.notEqual(approvedRevisionDigest(dir), firstDigest);
    assert.notEqual(swapped.sections.find((section) => section.id === "opening")?.designId, opening.designId);
    assert.equal(swapped.sections.find((section) => section.id === "footer")?.designId, footer.designId);
    assert.notEqual(swappedPreview, firstPreview);
    assert.match(swappedPreview, new RegExp(alt.id));

    useUploadedLogo(dir, "mark.svg", Buffer.from("<svg xmlns=\"http://www.w3.org/2000/svg\"><text>Two</text></svg>"));
    const logoDigest = approvedRevisionDigest(dir);
    assert.notEqual(logoDigest, approvedRevisionDigest.length === 0 ? "" : firstDigest);
    assert.notEqual(compileApprovedBuildInputs(dir).logo.digest, first.logo.digest);
    const afterLogo = renderApprovedPreview(dir);
    assert.match(afterLogo, /Two/);

    const seams = readSectionFlow(dir);
    writeFileSync(
      path.join(dir, ".hitchhiker", "section-design.json"),
      `${JSON.stringify({
        ...seams,
        seams: seams.seams.map((seam, index) => (index === 0 ? { ...seam, transition: "slide-up" } : seam)),
      }, null, 2)}\n`,
    );
    assert.notEqual(approvedRevisionDigest(dir), logoDigest);
    assert.match(renderApprovedPreview(dir), /slide-up/);
    const stable = approvedRevisionDigest(dir);
    assert.equal(approvedRevisionDigest(dir), stable);
  } finally {
    removeTempDir(dir);
  }
});

test("Show four more leaves the approved section selection alone", () => {
  const dir = project();
  try {
    startSectionChoice(dir, FARM_ANSWERS, "Finca Directa");
    const designed = beginSectionDesign(dir, "Finca Directa");
    pickSectionOption(dir, designed.options[0]?.id ?? "");
    const before = compileApprovedBuildInputs(dir).sections[0]?.designId;
    moreSectionOptions(dir, "Finca Directa");
    applyFlowChoice(dir, "section-more", "Four more designs.");
    assert.equal(compileApprovedBuildInputs(dir).sections[0]?.designId, before);
    assert.match(readSiteBrief(dir) ?? "", /Home, Listings, Contact/);
    assert.equal((readSiteBrief(dir) ?? "").includes("Four more designs."), false);
  } finally {
    removeTempDir(dir);
  }
});

test("unsupported flow actions are rejected and section picks do not overwrite Pages", () => {
  const dir = project();
  try {
    applyFlowChoice(dir, "section-pick", "footer-1-a");
    assert.match(readSiteBrief(dir) ?? "", /Home, Listings, Contact/);
    assert.throws(() => applyFlowChoice(dir, "not-a-real-action", "x"), /Unsupported flow action/);
  } finally {
    removeTempDir(dir);
  }
});

test("changing video to photos retires the opening-film answer and keeps the contact restriction", async () => {
  const dir = project();
  try {
    writeFileSync(
      path.join(dir, ".hitchhiker", "interview.json"),
      `${JSON.stringify([
        ...FARM_ANSWERS,
        { id: "Q-22", value: "Make videos with Grok Imagine", status: "ANSWERED" },
        { id: "Q-22a", value: "A tractor crossing a field at dawn", status: "ANSWERED" },
        { id: "Q-24", value: "Do not invent contact details.", status: "ANSWERED" },
      ])}\n`,
    );
    writeFileSync(
      path.join(dir, ".hitchhiker", "SITE-BRIEF.md"),
      "# Site Brief\n\n## Imagery\n\nMake videos with Grok Imagine. A tractor crossing a field at dawn.\n\n## Limits\n\nDo not invent contact details.\n",
    );
    writeFileSync(path.join(dir, ".hitchhiker", "brief-yes.json"), `${JSON.stringify({ approved: true })}\n`);
    writeFileSync(
      path.join(dir, ".hitchhiker", "brief-pending.json"),
      `${JSON.stringify({ status: "approved", draft: null, buildStarted: false, planApproved: true, error: "", note: "", fallback: false })}\n`,
    );
    const revision = readProjectRevision(dir);
    recordPendingJob(dir, {
      id: "video-1",
      step: "video",
      inputRevision: revision.inputRevision,
      status: "pending",
      result: "",
    });
    writeFileSync(
      path.join(dir, ".hitchhiker", "interview.json"),
      `${JSON.stringify([
        ...FARM_ANSWERS,
        { id: "Q-22", value: "Photos only, no video", status: "ANSWERED" },
        { id: "Q-22a", value: "A tractor crossing a field at dawn", status: "ANSWERED" },
        { id: "Q-24", value: "Do not invent contact details.", status: "ANSWERED" },
      ])}\n`,
    );
    const saved = applyAnswerCorrection(dir, { questionId: "Q-22", text: "Photos only, no video", confirmOwnerReplace: true });
    assert.equal(saved.ok, true);
    const brief = readSiteBrief(dir) ?? "";
    assert.match(brief, /Photos only/);
    assert.equal(brief.includes("tractor"), false);
    assert.match(brief, /Do not invent contact details/);
    const answers = JSON.parse(readFileSync(path.join(dir, ".hitchhiker", "interview.json"), "utf8")) as Array<{
      id: string;
      status?: string;
      value: string;
    }>;
    assert.equal(answers.find((answer) => answer.id === "Q-22a")?.status, "NOT_APPLICABLE");
    const reopened = await openInterview(dir, "standard");
    assert.notEqual(reopened.next()?.id, "Q-22a");
    const yes = JSON.parse(readFileSync(path.join(dir, ".hitchhiker", "brief-yes.json"), "utf8")) as { approved: boolean };
    assert.equal(yes.approved, false);
    const pending = JSON.parse(readFileSync(path.join(dir, ".hitchhiker", "brief-pending.json"), "utf8")) as { planApproved: boolean };
    assert.equal(pending.planApproved, false);
    const finished = finishPendingJob(dir, "video-1", "Imagine video ready");
    assert.equal(finished?.status, "stale");
    assert.equal(readPendingJobs(dir)[0]?.result, "");
    const previewFacts = deterministicBrief(loadFacts(dir), "en");
    assert.match(previewFacts.imagery, /Photos only/);
    assert.equal(previewFacts.imagery.includes("tractor"), false);
    assert.match(previewFacts.limits, /Do not invent contact details/);
  } finally {
    removeTempDir(dir);
  }
});

test("a second tab with an old revision cannot overwrite a newer correction", () => {
  const dir = project();
  try {
    const first = readProjectRevision(dir);
    applyAnswerCorrection(dir, { questionId: "Q-09", text: "Home, Listings, About, Contact", confirmOwnerReplace: true });
    const stale = applyAnswerCorrection(dir, {
      questionId: "Q-09",
      text: "Home only",
      baseRevision: first.revision,
      confirmOwnerReplace: true,
    });
    assert.equal(stale.conflict, true);
    assert.equal(stale.ok, false);
  } finally {
    removeTempDir(dir);
  }
});

test("Back and Skip never approve unrelated phases", () => {
  let flow = emptyFlow();
  assert.equal(canStartPhase(flow, "taste"), false);
  flow = approvePhase(flow, "taste");
  assert.equal(flow.approved.includes("taste"), false);
  assert.equal(flow.approved.includes("connect"), false);
  const dir = project();
  try {
    writeFlow(dir, emptyFlow());
    writeTailored(dir, skipTailored(emptyTailored()));
    const saved = readFlow(dir);
    assert.deepEqual(saved.approved, []);
  } finally {
    removeTempDir(dir);
  }
});

test("shared and separate visitor paths produce different briefs and two entry actions", () => {
  const shared = deterministicBrief(
    {
      answers: [
        { id: "Q-02", value: "A farmland listing marketplace for farmers and expats." },
        { id: "Q-05", value: "Farmers and expats" },
        { id: "Q-05a", value: "One shared path" },
        { id: "Q-09", value: "Home, Listings, Contact" },
      ],
      uploads: [],
      crawlNotes: [],
    },
    "en",
  );
  const split = deterministicBrief(
    {
      answers: [
        { id: "Q-02", value: "A farmland listing marketplace for farmers and expats." },
        { id: "Q-05", value: "Farmers and expats" },
        { id: "Q-05a", value: "Each group gets its own path" },
        { id: "Q-09", value: "Home, Listings, Contact" },
      ],
      uploads: [],
      crawlNotes: [],
    },
    "en",
  );
  assert.notEqual(shared.visitor, split.visitor);
  assert.notEqual(shared.pages, split.pages);
  assert.match(split.visitor, /Find listings/);
  assert.match(split.visitor, /Post a listing/);
  assert.match(split.action, /Find listings/);
  assert.match(split.pages, /\/listings|Find listings/);
});

test("Browse listings does not skip the success question on the interview cursor", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-cursor-"));
  try {
    const session = await openInterview(dir, "standard");
    const seen: string[] = [];
    for (let step = 0; step < 30; step += 1) {
      const question = session.next();
      if (question === null) break;
      seen.push(question.id);
      if (question.id === "Q-01") await session.command({ type: "answer", text: "Finca Directa" });
      else if (question.id === "Q-02") {
        await session.command({
          type: "answer",
          text: "A farmland listing marketplace for farmers and expats in Costa Rica.",
        });
      } else if (question.id === "Q-05") await session.command({ type: "answer", text: "Farmers and expats" });
      else if (question.id === "Q-05a") await session.command({ type: "answer", text: "Each group gets its own path" });
      else if (question.id === "Q-06") await session.command({ type: "answer", text: "Browse listings" });
      else if (question.id === "Q-08") {
        assert.match(question.ask, /success/i);
        break;
      } else await session.command({ type: "skip" });
    }
    assert.equal(seen.includes("Q-08"), true);
    const offered = adaptiveOffer(loadTree(treeFile), [
      { id: "Q-06", status: "ANSWERED", value: "Browse listings" },
    ]);
    assert.equal(offered.some((question) => question.id === "Q-08"), true);
  } finally {
    removeTempDir(dir);
  }
});

test("four dislikes mean zero chosen references, and skip keeps a user-supplied reference", () => {
  const pack = loadGallery(packFile);
  const dealt = dealTailored(emptyTailored(), pack, { answers: [{ id: "Q-02", value: "Farmland listings" }] });
  let state = dealt.state;
  for (const card of dealt.cards) state = recordTailoredReaction(state, card.url, "not-for-me");
  const continued = continueTailored(state);
  assert.deepEqual(continued.picks, []);
  assert.equal(continued.shown.length > 0, true);
  const dir = project();
  try {
    writeFileSync(
      path.join(dir, ".hitchhiker", "SITE-BRIEF.md"),
      "# Site Brief\n\n## References\n\nhttps://olsonkundig.com/\n",
    );
    writeTailored(dir, skipTailored(state));
    applyFlowChoice(dir, "gallery-skip", "https://olsonkundig.com/");
    assert.match(readSiteBrief(dir) ?? "", /olsonkundig/);
    assert.equal(readTailored(dir).skipped, true);
  } finally {
    removeTempDir(dir);
  }
});

test("an uploaded logo keeps its bytes and the preview header uses that asset", () => {
  const dir = project();
  try {
    const bytes = Buffer.from("<svg xmlns=\"http://www.w3.org/2000/svg\"><text id=\"farm-mark\">Farm mark</text></svg>");
    const saved = useUploadedLogo(dir, "owner-logo.svg", bytes);
    assert.equal(saved.pickedId, "logo.svg");
    assert.equal(readFileSync(path.join(dir, ".hitchhiker", "brand", "logo.svg")).equals(bytes), true);
    designAll(dir);
    const preview = renderApprovedPreview(dir);
    assert.match(preview, /farm-mark/);
    assert.match(preview, /data-logo="logo.svg"/);
  } finally {
    removeTempDir(dir);
  }
});

test("section concepts look like the requested section and stay labeled as wireframes", () => {
  const dir = project();
  try {
    startSectionChoice(dir, FARM_ANSWERS, "Finca Directa");
    const opening = beginSectionDesign(dir, "Finca Directa");
    const openingSvg = readFileSync(path.join(dir, opening.options[0]?.imageRel ?? ""), "utf8");
    assert.match(openingSvg, /Wireframe until a real preview exists/);
    assert.equal(openingSvg.includes("· logo"), false);
    pickSectionOption(dir, opening.options[0]?.id ?? "");
    chooseTransition(dir, "gentle-fade", true);
    let guard = 0;
    while (!readyForBuild(readSectionFlow(dir)) && guard < 20) {
      const state = beginSectionDesign(dir, "Finca Directa");
      if (state.options[0] !== undefined) pickSectionOption(dir, state.options[0].id);
      const next = readSectionFlow(dir);
      if (next.awaitingTransition) chooseTransition(dir, "gentle-fade", false);
      guard += 1;
    }
    const footer = readSectionFlow(dir).sections.find((section) => section.id === "footer");
    assert.ok(footer);
    const footerSvg = readFileSync(path.join(dir, ".hitchhiker", "section-design", "footer-1-a.svg"), "utf8");
    assert.match(footerSvg, /Navigate|Home · Listings/);
    const listingFile = path.join(dir, ".hitchhiker", "section-design", "listings-1-a.svg");
    const listingSvg = readFileSync(listingFile, "utf8");
    assert.match(listingSvg, /Filters|listing/i);
  } finally {
    removeTempDir(dir);
  }
});

test("compileApprovedBuildInputs fills media and accounts from the interview", () => {
  const dir = project();
  try {
    writeFileSync(
      path.join(dir, ".hitchhiker", "interview.json"),
      `${JSON.stringify([
        ...FARM_ANSWERS,
        { id: "Q-10", value: "Listings with photos and video, accounts for farmers.", status: "ANSWERED" },
        { id: "Q-21", value: "Slow drift", status: "ANSWERED" },
        { id: "Q-22", value: "Make videos with Grok Imagine", status: "ANSWERED" },
        { id: "Q-22a", value: "A farmer opening a gate at dawn", status: "ANSWERED" },
      ])}\n`,
    );
    const imagine = compileApprovedBuildInputs(dir);
    assert.equal(imagine.media.source, "imagine");
    assert.equal(imagine.media.motion, "Slow drift");
    assert.equal(imagine.media.opening, "A farmer opening a gate at dawn");
    assert.equal(imagine.capabilities.needed, true);
    assert.equal(imagine.capabilities.capabilities.includes("accounts"), true);
    const first = approvedRevisionDigest(dir);
    writeFileSync(
      path.join(dir, ".hitchhiker", "interview.json"),
      `${JSON.stringify([
        ...FARM_ANSWERS,
        { id: "Q-10", value: "Listings with photos and video, accounts for farmers.", status: "ANSWERED" },
        { id: "Q-21", value: "Slow drift", status: "ANSWERED" },
        { id: "Q-22", value: "Photos only, no video", status: "ANSWERED" },
      ])}\n`,
    );
    const photos = compileApprovedBuildInputs(dir);
    assert.equal(photos.media.source, "photos");
    assert.notEqual(approvedRevisionDigest(dir), first);
  } finally {
    removeTempDir(dir);
  }
});
