import { setSignatureClose } from "@hitchhiker/engine";
import { signatureCloseFailure } from "./signature-gate.ts";

setSignatureClose(signatureCloseFailure);

export const PACKAGE_NAME = "@hitchhiker/qa";
export {
  benchMayStart,
  compareBrief,
  compareCampaign,
  deskPagesDiffer,
  isTemplateClone,
  richnessIndex,
} from "./visual-bench.ts";
export type { BriefComparison, PageScore, PairVote } from "./visual-bench.ts";
export { checkRecipeDir, checkRecipes } from "./recipe-check.ts";
export type { RecipeFinding, RecipeRule } from "./recipe-check.ts";
export { runMotionProbe } from "./motion-probe.ts";
export type { MotionProbeOptions, MotionProbeReport } from "./motion-probe.ts";
export { juryWithPatterns, patternPageFailures, scorePatterns } from "./pattern-score.ts";
export {
  CLS_MAX,
  CSS_BUDGET_BYTES,
  GLB_BUDGET_BYTES,
  INITIAL_TRANSFER_BUDGET_BYTES,
  INP_MAX_MS,
  JS_BUNDLE_BUDGET_BYTES,
  LCP_MAX_MS,
  TBT_PROXY_MS,
  VIDEO_BUDGET_BYTES,
  WEBGL_CONTEXT_MAX,
  evaluateAssetWeights,
  evaluateBlueprintPerformance,
  evaluateDevicePerformance,
  evaluatePerformance,
  evaluateRafLoops,
  performanceBesideCompare,
  scanBuiltOutput,
} from "./performance-gate.ts";
export type {
  BlueprintBudgetInput,
  BlueprintBudgetResult,
  BuiltAsset,
  DeviceLab,
  DevicePerformanceInput,
  DevicePerformanceResult,
  DeviceRunInput,
  PerformanceInput,
  PerformanceResult,
  SourceFile,
} from "./performance-gate.ts";
export { MOBILE_LH_RUNS, PHONE_CATEGORY_FLOOR, evaluateDeviceLh, evaluateMedianPhone, webglLcpIsPoster } from "./lighthouse-gate.ts";
export type { DeviceLhResult, DeviceRecord, DeviceSlot, LhViewport } from "./lighthouse-gate.ts";
export {
  REAL_DEVICE_EMULATION,
  TABLET_VIEWPORT,
  installedTbtP10,
  loadInstalledPresets,
  printDesktopThrottling,
} from "./lighthouse-preset.ts";
export type { LhPreset, ScreenEmulation, ThrottlingProfile } from "./lighthouse-preset.ts";
export { judgeAward } from "./award-jury.ts";
export type { AwardInput, AwardResult } from "./award-jury.ts";
export type {
  PatternDimensions,
  PatternInput,
  PatternPage,
  PatternScore,
  PatternUsage,
  VisionScores,
} from "./pattern-score.ts";
export {
  EMULATION_LIMITS,
  MATRIX_DESKTOP_WIDTHS,
  MATRIX_PHONE_WIDTHS,
  MATRIX_TABLET_WIDTHS,
  MATRIX_WIDTH_ENGINES,
  OPTIONAL_DEVICE_LABS,
  OPTIONAL_ENGINES,
  PHONE_CLASS_WIDTHS,
  LAYOUT_GATE_VIEWPORTS,
  buildDeviceMatrix,
  missingDescriptorMessage,
  runDeviceMatrix,
  widthCoverage,
} from "./device-matrix.ts";
export type {
  DeviceDescriptor,
  DeviceMap,
  DeviceMatrixRun,
  DeviceProject,
  WidthCheck,
  WidthCoverage,
} from "./device-matrix.ts";
export { captureLiveDeviceMatrix } from "./device-run.ts";
export { stateSweepProjects } from "./device-matrix.ts";
export { UI_STATES, ZOOM_PERCENT, evaluateStateSweeps, stateFixture } from "./state-sweep.ts";
export type { StateFixture, SweepReport, UiState, ZoomSample } from "./state-sweep.ts";
export {
  MOBILE_CHOREOGRAPHY_VIEWPORT,
  MOBILE_PIN_SPACER_MAX_RATIO,
  TEXT_CHECK_WIDTHS,
  evaluateAlignmentFlip,
  evaluateAwkwardLayout,
  evaluateMobile,
  evaluateMobileChoreography,
  inspectAlignmentFlipHtml,
  inspectMobileFixtureHtml,
  measureAwkwardLayout,
  measureMobileChoreography,
  runMobileChecks,
} from "./mobile-checks.ts";
export { evaluateNavFooter } from "./craft-gate.ts";
export { PALETTE_TARGETS, PALETTE_TOLERANCE, checkPaletteProportion } from "./palette-proportion.ts";
export { readHeadings, scoreSelf, selfScoreVerdict } from "./self-score.ts";
export type { CriterionScore, SelfScoreInput, SelfScoreReport, SweepMeasurement } from "./self-score.ts";
export type { PaletteProportionInput, PaletteProportionResult, PaletteShare } from "./palette-proportion.ts";
export type { NavFooterInput, NavFooterResult, NavTarget } from "./craft-gate.ts";
export type {
  AwkwardLayoutReport,
  AwkwardLayoutSample,
  LayoutFault,
  LayoutFaultSeverity,
  MenuScript,
  MobileChoreographyReport,
  MobileChoreographySample,
  MobileDocument,
  MobileReport,
  MobileRun,
  TargetBox,
  TextSample,
} from "./mobile-checks.ts";
export { PRIMARY_TARGET_MIN, jurorMobileEvidence } from "./mobile-checks.ts";
export { jurorAxeEvidence } from "./a11y-gate.ts";
export { jurorHeadingEvidence } from "./detail-pass.ts";
export { JUROR_FLOOR_ROWS, measureJurorFloor } from "./juror-floor.ts";
export type { JurorFloorReport, JurorFloorRow, JurorRow, JurorSample } from "./juror-floor.ts";
export {
  OPACITY_KEEP_MS,
  OPACITY_KEEP_NOTE,
  PHONE_FRAME_MAX_MS,
  PHONE_LONG_TASK_MAX_MS,
  classifyMotion,
  evaluateReducedMotion,
  evaluateReducedMotionHandover,
  inspectReducedMotionHtml,
  judgePhoneScene,
  measureReducedMotionHandover,
  posesMatch,
  runReducedMotion,
  stillIsArtDirected,
} from "./reduced-motion.ts";
export type {
  LenisMotion,
  MotionSection,
  PhoneSceneJudgement,
  PhoneSceneSample,
  ReducedMotionHandoverReport,
  ReducedMotionHandoverSample,
  ReducedReport,
  ReducedRun,
  ReducedSample,
  TierZeroStill,
} from "./reduced-motion.ts";
export { AI_CLUSTER_VISION_KEYS, isComplianceSlopFault, judgeAiCluster, judgeTieredSlop, lintSlop } from "./antislop.ts";
export type {
  AiClusterHit,
  AiClusterInput,
  AiClusterResult,
  AiClusterVisionKey,
  ReflexWaiver,
  SlopHit,
  SlopTier,
  TieredSlopHit,
  TieredSlopInput,
  TieredSlopResult,
} from "./antislop.ts";
export { rankBeautyIssues } from "./beauty-gate.ts";
export type { RankedBeautyIssue } from "./beauty-gate.ts";
export {
  SCREENSHOT_FIX_MAX_ROUNDS,
  SCREENSHOT_FIX_TOP,
  elevateRound,
  judgeSectionLock,
  recordElevateDefectRetest,
  runElevateAfterJurorFloor,
  runScopedSectionEdit,
  runScreenshotFixLoop,
  screenshotFixWidths,
} from "./elevate-loop.ts";
export type {
  ElevateRoundDeps,
  ElevateRoundResult,
  ElevateRoundScores,
  ScreenshotFixCapture,
  ScreenshotFixReport,
  SectionEditScope,
  SectionLockResult,
  SectionLockShot,
} from "./elevate-loop.ts";
export {
  DEFAULT_ELEVATE_ROUNDS,
  ELEVATE_SCORE_GAIN,
  elevateStopWhen,
  runElevateLoop,
} from "./elevate-rounds.ts";
export { loadElevateMenu } from "./elevate-menu.ts";
export type { ElevateMenuCandidate, ElevateMenuPass, ElevateSourceRef } from "./elevate-menu.ts";
export { readElevateLedger } from "./elevate-ledger.ts";
export type {
  ElevateLedger,
  ElevateLedgerPick,
  ElevateLedgerRevert,
  ElevateLedgerRound,
  ElevateLedgerScores,
} from "./elevate-ledger.ts";
export type {
  ElevateLoopResult,
  ElevateLoopSnapshot,
  ElevateScores,
  ElevateStop,
  ElevateStopRule,
  RunElevateLoopInput,
} from "./elevate-rounds.ts";
export { REVIEW_WIDTHS, captureAll, sectionBuffersDiffer, shotPairGap } from "./screenshots.ts";
export { REDESIGN_STEPS, judgeRedesignOrder } from "./redesign-order.ts";
export type { RedesignOrderResult, RedesignStepId, RedesignStepShot, RedesignStoredShot } from "./redesign-order.ts";
export { PARALLEL_VARIANT_COUNT, combineSectionVariants } from "./variants.ts";
export type {
  ApprovedDirection,
  CombineArtifact,
  CombineRegion,
  CombineResult,
  SectionVariant,
  VariantPick,
} from "./variants.ts";
export { closeDefect, judgeDefectLog, retestAfterElevate } from "./defect-log.ts";
export {
  PRESERVE_FUNCTIONALITY,
  callModelIfPreserved,
  elevatePickPrompt,
  redesignPrompt,
  runRedesignPrompt,
  withPreservePrompt,
} from "./preserve-prompt.ts";
export type { DefectClose, DefectLogJudgement, DefectRecord, DefectRetest, DefectSeverity } from "./defect-log.ts";
export { renderDefectLog } from "./report.ts";
export { loadElevateReview } from "./review-project.ts";
export type { ElevateReviewGap, ElevateReviewLoad } from "./review-project.ts";
export { realQualityGates, runElevateReview, runJuryReview, runVerdictReview } from "./review-runners.ts";
export type { PhonePictureSignals, QualityGates, ReviewProject, ReviewRun } from "./review-runners.ts";
export { GRADE_AXIS_TOLERANCE, checkImageryGrade, imageryGradeName } from "./imagery-grade.ts";
export type { ImageryGradeResult, ImagerySample } from "./imagery-grade.ts";
export { auditImageCredits, auditSourcedMedia, imageUrlsIn, mediaRefsIn } from "./licenses.ts";
export type { ImageCreditAudit, MediaRef, SourcedMediaAudit } from "./licenses.ts";
export { GATE_IDS, GATE_REGISTRY, gatesJsonPath, runAllGates } from "./gates/registry.ts";
export type {
  ContrastReading,
  GateEntry,
  GateId,
  GateProject,
  GateReport,
  GateResult,
  GateRunners,
  GateStatus,
  LighthouseRunInput,
  MatrixRunInput,
  MedianPhoneInput,
  MotionRunInput,
} from "./gates/registry.ts";
export { decideReview } from "./verdict.ts";
export {
  INTERACTION_LIMIT_MS,
  SUMMARY_MAX_BYTES,
  TYPE_SIZE_TOLERANCE_PX,
  assertionsFromDesign,
  designChecksFrom,
  evaluateCollectedFacts,
  probesForSection,
  sectionSelectors,
  sectionSpecsForPage,
  sectionsInScope,
  summaryForModel,
  toHex,
} from "./cdp-assertions.ts";
export type {
  AxeSample,
  CdpAssertion,
  CdpAssertionReport,
  CdpCheck,
  CdpScope,
  CollectedBoxes,
  CollectedFacts,
  DesignChecks,
  Finding,
  InteractionProbe,
  InteractionSample,
  RectSample,
  SectionSpec,
  StyleRole,
  StyleSample,
  TapSample,
  TextBoxSample,
} from "./cdp-assertions.ts";
export {
  evaluateOptical,
  opticalFixInstructions,
  opticalMarksFromDesign,
} from "./optical-checks.ts";
export { checkSignature, signatureCloseFailure } from "./signature-gate.ts";
export type { SignatureGateFailure } from "./signature-gate.ts";
export type {
  OpticalBaselineSample,
  OpticalCentringSample,
  OpticalFacts,
  OpticalMotionSample,
  OpticalStateSample,
  OpticalSymmetrySample,
  OpticalTrackingSample,
} from "./optical-checks.ts";
export {
  CDP_NAV_TIMEOUT_MS,
  CDP_WIDTHS,
  collectInBrowser,
  runCdpAssertions,
} from "./cdp-runner.ts";
export type {
  CdpAssertionRun,
  CdpCollectRequest,
  CdpCollector,
  CdpPageInput,
  RunCdpAssertionsInput,
} from "./cdp-runner.ts";
export { checkVariantStructure } from "@hitchhiker/engine";
export {
  compareToComp,
  chromiumReady,
  inspectLiveText,
  runCompGate,
} from "./comp-compare.ts";
export { probeVariantStructure, structureProbeExpression } from "./variant-structure-probe.ts";
export type { ProbeVariantStructureInput, StructureDomReading } from "./variant-structure-probe.ts";
export { DESIGN_CHECK_STATUSES, designGatesHold } from "./design-gate-status.ts";
export type { DesignCheck, DesignCheckStatus, DesignGateReport } from "./design-gate-status.ts";
export {
  FIRST_INTERACTIVE_SCENE_BUDGET_BYTES,
  FIRST_STATIC_VIEW_BUDGET_BYTES,
  HIT_TARGET_MIN_PX,
  SUBJECT_OUTSIDE_SHARE_MAX,
} from "./design-gate-thresholds.ts";
export { inspectLayoutHtml } from "./viewport-layout-gate.ts";
export { inspectScrollTrapHtml } from "./scroll-trap-gate.ts";
export { inspectResilienceHtml } from "./resilience-gate.ts";
export { inspectLinkSanityHtml } from "./link-sanity.ts";
export { inspectColdPerformanceHtml } from "./cold-performance-gate.ts";
export type { ColdPerformanceMetrics, ColdPerformanceReport } from "./cold-performance-gate.ts";
export { inspectTypographyDefaultsHtml } from "./typography-defaults.ts";
export { runSiteDesignGates, siteDesignGatesPath } from "./site-design-gates.ts";
export type { SiteDesignGateRequest, SiteDesignGateResult, SiteDesignPart } from "./site-design-gates.ts";
