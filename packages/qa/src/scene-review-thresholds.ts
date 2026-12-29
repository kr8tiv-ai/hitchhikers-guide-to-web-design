/**
 * Spec 036b thresholds. Tune here. Checks import these names.
 */

export const CLEAN_PLATE_TEXT_SCORE_WARN = 0.35;
export const CLEAN_PLATE_TEXT_SCORE_HARD = 0.7;
export const CLEAN_PLATE_SUBJECT_NCC_HARD = 0.82;
export const CLEAN_PLATE_CARD_FILL_MIN = 0.72;

export const REVERSIBILITY_PIXEL_TOLERANCE = 0.04;
export const DEAD_SCROLL_PIXEL_TOLERANCE = 0.012;
export const DEAD_SCROLL_HARD_VIEWPORTS = 2;
export const TRANSITION_SAMPLE_PAD = 0.02;
export const MOTION_SETTLE_MS = 80;

export const LIGHTING_SEPARATION_FLOOR = 0.18;
export const LIGHTING_SEPARATION_TARGET = 0.35;
export const LIGHTING_STEP_TOLERANCE = 0.22;
export const LIGHTING_KEY_ANGLE_TOLERANCE = 45;

export const MOTION_REVIEW_VIEWPORTS = [
  { width: 1440, height: 900, label: "1440x900" },
  { width: 390, height: 844, label: "390x844" },
] as const;
