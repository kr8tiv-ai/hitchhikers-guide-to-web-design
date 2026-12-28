import "@hitchhiker/engine";

export const PACKAGE_NAME = "@hitchhiker/assets";

export { logoDirections, pickFour, quoteTopFour, renderFour } from "./logo-concepts.ts";
export type { LogoDirection, LogoKind, LogoRenderDeps } from "./logo-concepts.ts";
export { grade, TINY_SIDE_REASON } from "./grade.ts";
export type { GradeFacts, GradeResult, MeasuredGradeFacts } from "./grade.ts";
export {
  ALREADY_LARGE_REASON,
  DEFAULT_TARGET_LONG_SIDE,
  REALESRGAN_PHOTO_MODEL,
  REALESRGAN_SCALE2_MODEL,
  UPSCALE_REVIEW_LINE,
  realesrganModelForScale,
  runUpscale,
  upscalePlan,
} from "./upscale.ts";
export type { UpscalePlan, UpscaleSpawn } from "./upscale.ts";
export {
  UPSCALER_LICENCE,
  UPSCALER_MANIFEST,
  UpscalerChecksumError,
  UpscalerOfflineError,
  ensureUpscaler,
  realesrganCacheRoot,
} from "./model-fetch.ts";
export type { EnsureUpscalerDeps, EnsureUpscalerResult, UpscalerManifestEntry } from "./model-fetch.ts";
export { KEYCHAIN_ACCOUNT, KEYCHAIN_SERVICE, MissingApiKeyError, readApiKey } from "./keychain.ts";
export type { KeychainGet, ReadKeyDeps } from "./keychain.ts";
export {
  FILE_DATA_URI_MAX_BYTES,
  IMAGINE_ORIGIN,
  IMAGE_EDITS_PATH,
  IMAGE_GENERATIONS_PATH,
  ImagineHttpError,
  POLL_CAP_MS,
  POLL_MAX_INTERVAL_MS,
  POLL_START_MS,
  VIDEO_GENERATIONS_PATH,
  VideoJobError,
  VideoPollTimeout,
  createImagineClient,
  editImage,
  fetchBytes,
  fileToDataUri,
  projectImageDataUri,
  generateImage,
  pollVideo,
  startVideo,
} from "./imagine-http.ts";
export type {
  EditRequest,
  GeneratedImage,
  HttpDeps,
  ImageRequest,
  ImagineClient,
  PollDeps,
  VideoRequest,
  VideoResolution,
} from "./imagine-http.ts";

export { quoteEdit } from "./prices.ts";
export type { EditJob } from "./prices.ts";
export {
  SCENE_MODEL,
  TRANSITION_MODEL,
  generateAmbientAsset,
  generateSceneBatch,
  generateTransitionBatch,
  importSceneGlbAsset,
  quoteAmbientAsset,
  quoteSceneBatch,
  quoteSceneTweak,
  quoteTransitionBatch,
  planBlueprintGeneration,
  reportImagineCapabilities,
  scenePrompt,
  tweakSceneCandidate,
  tweakSceneOption,
} from "./blueprint-generate.ts";
export { describeImagineConnection } from "./imagine-provider.ts";
export type { Capabilities, ImagineProvider, ImagineProviderDeps, JobResult, VideoJob } from "./imagine-provider.ts";
export {
  acquireDrawLock,
  drawLockFile,
  GENERATION_STALE_MS,
  recoverInterruptedJobs,
  releaseDrawLock,
  withDrawLock,
} from "./generation-state.ts";
export type { GenerationRecord, GenerationStatus } from "./generation-state.ts";
export { GenerationLockError } from "./generation-state.ts";
export type {
  BlueprintGenerateDeps,
  BlueprintQuote,
  SceneDrawResult,
  TransitionDrawResult,
} from "./blueprint-generate.ts";
export { RealSubjectError, planBatch, readSpend, recordSpend, runBatch, spendFile } from "./imagine-run.ts";
export {
  ImagineHandsBack,
  browserHandsBackProvider,
  browserImagineProvider,
  generateSectionStills,
  grokCliProvider,
  readMediaSettings,
  resolveDeskProvider,
} from "./section-generate.ts";
export type {
  GenerateSectionResult,
  ImaginePageDriver,
  MediaEditResult,
  MediaProvider,
  MediaSettings,
  MediaVideoRequest,
} from "./section-generate.ts";
export {
  AVIF_QUALITY,
  DEFAULT_VARIANT_WIDTHS,
  MAX_RUN_BYTES,
  MAX_VARIANT_BYTES,
  MAX_VARIANT_WIDTH,
  MAX_VARIANTS_PER_IMAGE,
  MEDIA_DISK_SPACE_FALLBACK,
  MIN_FREE_BYTES,
  WEBP_QUALITY,
  MediaBudgetExceededError,
  MediaDiskSpaceError,
  assertFreeForMedia,
  formatByteCount,
  formatMediaDiskSpaceReason,
  readMediaBudget,
  requiredFreeBytes,
  runMediaEncode,
  selectVariantWidths,
  variantWidthsForProject,
  volumeLabel,
} from "./media-budget.ts";
export type { MediaBudget, MediaEncodeReport, StatFsFn, VariantManifest } from "./media-budget.ts";
export type { RunBatchDeps, SpendEntry, SpendLedger } from "./imagine-run.ts";
export { DIY_SUFFIX, writeDiyPack } from "./diy-pack.ts";
export { importDiyFiles } from "./diy-import.ts";
export {
  WEAK_GRADE_BELOW,
  assetsFile,
  diyDir,
  generatedDir,
  loadSlots,
  proposeReplacement,
  readAssetTable,
  refusesRealReplacement,
  renderAssets,
  rowFromSlot,
  slotsFile,
  updateAssetRows,
} from "./slots.ts";
export type { AssetRow, AssetSlot, AssetSource, ReplacementInput, ReplacementProposal } from "./slots.ts";
