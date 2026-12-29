/**
 * Named thresholds for Spec 036a. Tune checks here, not inside each gate.
 */

import { PRIMARY_TARGET_MIN } from "./mobile-checks.ts";
import { BLUEPRINT_INITIAL_TRANSFER_BUDGET_BYTES } from "@hitchhiker/engine";
import { TYPE_MIN_BODY_PX } from "./type-gate.ts";

/** Share of the main subject that may sit outside the viewport or camera crop. */
export const SUBJECT_OUTSIDE_SHARE_MAX = 0.15;

/** Touch hit area. Same 44px bar as the mobile checks. */
export const HIT_TARGET_MIN_PX = PRIMARY_TARGET_MIN;

/** Desktop pointer hit area warning floor. */
export const DESKTOP_HIT_TARGET_WARN_PX = 24;

/** Text zoom used by the layout gate. */
export const TEXT_ZOOM_FACTOR = 2;

/** Overlap smaller than this, in CSS px, is ignored as rounding. */
export const OVERLAP_MIN_PX = 2;

/** First static view byte budget. Deterministic, so it is a hard gate. */
export const FIRST_STATIC_VIEW_BUDGET_BYTES = 1_000_000;

/** First interactive scene. Same ceiling as the blueprint transfer budget. */
export const FIRST_INTERACTIVE_SCENE_BUDGET_BYTES = BLUEPRINT_INITIAL_TRANSFER_BUDGET_BYTES;

export const FIRST_USEFUL_PAINT_WARN_MS = 2500;
export const FIRST_CONTROLLABLE_FRAME_WARN_MS = 4000;
export const DROPPED_FRAMES_WARN = 8;
export const PEAK_JS_HEAP_WARN_BYTES = 80 * 1024 * 1024;

export const UI_BODY_WEIGHT_MAX = 3;
export const BODY_SIZE_MIN_PX = TYPE_MIN_BODY_PX;
export const BODY_SIZE_MAX_PX = 18;
export const NAV_SIZE_MIN_PX = 14;
export const NAV_SIZE_MAX_PX = 16;

export const CONTEXT_LOSS_RETRY_MAX = 2;
export const ASSET_TIMEOUT_MS = 1500;

export const COLD_CPU_THROTTLE = 4;
export const COLD_DOWNLOAD_BPS = (1.6 * 1024 * 1024) / 8;
export const COLD_UPLOAD_BPS = (750 * 1024) / 8;
export const COLD_LATENCY_MS = 150;

export const SCROLL_TRAP_VIEWPORTS = [
  { id: "phone-390", width: 390, height: 844 },
  { id: "phone-360", width: 360, height: 640 },
] as const;

export const SCENE_SIZED_SHARE = 0.8;
