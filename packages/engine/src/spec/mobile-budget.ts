/**
 * Mobile choreography and payload budgets for the locked Grok Build package.
 * These numbers are the contract written into spec/LAYERS.json, spec/STACK.md,
 * and each spec/prompts file. QA reads the same ceilings.
 */

export const MOBILE_UNPIN_BELOW_PX = 768;
export const MOBILE_MIN_TAP_TARGET_PX = 44;
export const MOBILE_VIEWPORT_WIDTH = 390;
export const MOBILE_VIEWPORT_HEIGHT = 844;
export const MOBILE_SINGLE_TICKER = "gsap.ticker";
export const MOBILE_REDUCED_MOTION_MODE = "handover";
export const DEFAULT_WEBGL_ON_MOBILE = "fallback";

export const BLUEPRINT_LCP_MAX_MS = 2500;
export const BLUEPRINT_CLS_MAX = 0.1;
export const BLUEPRINT_INP_MAX_MS = 200;
export const BLUEPRINT_JS_BUDGET_BYTES = 512 * 1024;
export const BLUEPRINT_CSS_BUDGET_BYTES = 120 * 1024;
export const BLUEPRINT_VIDEO_BUDGET_BYTES = 4 * 1024 * 1024;
export const BLUEPRINT_GLB_BUDGET_BYTES = 5 * 1024 * 1024;
export const BLUEPRINT_INITIAL_TRANSFER_BUDGET_BYTES = 8 * 1024 * 1024;

export type WebglOnMobile = "fallback" | "light";

export interface MobileChoreographyPlan {
  unpinBelowPx: number;
  minTapTargetPx: number;
  webglOnMobile: WebglOnMobile;
  singleTicker: "gsap.ticker";
  reducedMotionMode: "handover";
}

export function defaultMobilePlan(webglOnMobile: WebglOnMobile = DEFAULT_WEBGL_ON_MOBILE): MobileChoreographyPlan {
  return {
    unpinBelowPx: MOBILE_UNPIN_BELOW_PX,
    minTapTargetPx: MOBILE_MIN_TAP_TARGET_PX,
    webglOnMobile,
    singleTicker: MOBILE_SINGLE_TICKER,
    reducedMotionMode: MOBILE_REDUCED_MOTION_MODE,
  };
}

export function parseMobilePlan(value: unknown): MobileChoreographyPlan {
  const fallback = defaultMobilePlan();
  if (typeof value !== "object" || value === null || Array.isArray(value)) return fallback;
  const row = value as Record<string, unknown>;
  const webgl = row.webglOnMobile === "light" ? "light" : "fallback";
  return {
    unpinBelowPx: MOBILE_UNPIN_BELOW_PX,
    minTapTargetPx: MOBILE_MIN_TAP_TARGET_PX,
    webglOnMobile: webgl,
    singleTicker: MOBILE_SINGLE_TICKER,
    reducedMotionMode: MOBILE_REDUCED_MOTION_MODE,
  };
}

export function mobilePlanProblems(label: string, plan: MobileChoreographyPlan): string[] {
  const problems: string[] = [];
  if (plan.unpinBelowPx !== MOBILE_UNPIN_BELOW_PX) {
    problems.push(`${label} must unpin below ${MOBILE_UNPIN_BELOW_PX}px.`);
  }
  if (plan.minTapTargetPx !== MOBILE_MIN_TAP_TARGET_PX) {
    problems.push(`${label} must keep tap targets at ${MOBILE_MIN_TAP_TARGET_PX}px.`);
  }
  if (plan.webglOnMobile !== "fallback" && plan.webglOnMobile !== "light") {
    problems.push(`${label} webglOnMobile must be fallback or light.`);
  }
  if (plan.singleTicker !== MOBILE_SINGLE_TICKER) {
    problems.push(`${label} must use ${MOBILE_SINGLE_TICKER} as the single ticker.`);
  }
  if (plan.reducedMotionMode !== MOBILE_REDUCED_MOTION_MODE) {
    problems.push(`${label} must use reducedMotionMode ${MOBILE_REDUCED_MOTION_MODE}.`);
  }
  return problems;
}

export function mobileChecklistLines(plan: MobileChoreographyPlan): string[] {
  return [
    `- Mobile: unpinBelowPx ${plan.unpinBelowPx}. Below ${plan.unpinBelowPx}px, shorten or unpin scroll scenes. Do not shrink a desktop pinned timeline onto a phone.`,
    `- Mobile: minTapTargetPx ${plan.minTapTargetPx}. Interactive controls are at least ${plan.minTapTargetPx} by ${plan.minTapTargetPx} CSS pixels.`,
    `- Mobile: webglOnMobile ${plan.webglOnMobile}. ${webglRule(plan.webglOnMobile)}`,
    `- Mobile: singleTicker ${plan.singleTicker}. One requestAnimationFrame loop.`,
    `- Mobile: reducedMotionMode ${plan.reducedMotionMode}. Instant state transitions and still fallbacks under prefers-reduced-motion: reduce.`,
    `- Mobile QA viewport: ${MOBILE_VIEWPORT_WIDTH}x${MOBILE_VIEWPORT_HEIGHT}.`,
  ];
}

export function stackBudgetMarkdown(plan: MobileChoreographyPlan = defaultMobilePlan()): string {
  return [
    "## Performance",
    "",
    "Hold 60fps on a typical laptop and a recent phone.",
    `Meet Core Web Vitals. LCP at most ${BLUEPRINT_LCP_MAX_MS} ms. CLS at most ${BLUEPRINT_CLS_MAX}. INP at most ${BLUEPRINT_INP_MAX_MS} ms.`,
    `JS bundle at most ${BLUEPRINT_JS_BUDGET_BYTES} bytes.`,
    `CSS at most ${BLUEPRINT_CSS_BUDGET_BYTES} bytes.`,
    `Each ambient video at most ${BLUEPRINT_VIDEO_BUDGET_BYTES} bytes.`,
    `Each GLB at most ${BLUEPRINT_GLB_BUDGET_BYTES} bytes.`,
    `Total initial transfer at most ${BLUEPRINT_INITIAL_TRANSFER_BUDGET_BYTES} bytes.`,
    "Load only the libraries the chosen effects use.",
    "When GSAP is present, keep one requestAnimationFrame loop on gsap.ticker.",
    "",
    "## Mobile choreography",
    "",
    "Rebuild the same story on a narrow screen. Do not merely shrink the desktop timeline.",
    ...mobileChecklistLines(plan).map((line) => line.replace(/^- /, "")),
    "Check 390x844 for horizontal overflow, 44px tap targets, unpinned scenes, and the WebGL fallback.",
    "",
    "## Reduced motion",
    "",
    `reducedMotionMode: ${plan.reducedMotionMode}. Honor prefers-reduced-motion: reduce.`,
    "Replace scroll-linked motion with a still layout and instant state changes.",
    "A locked transition clip is a motion blueprint. Under reduced motion, use the designed handover instead of playing the clip.",
    "No continuous scroll-linked animation, and no auto-playing unmuted or unpaused blueprint clip.",
    "Every section stays visible and readable.",
  ].join("\n");
}

export function promptBudgetLines(plan: MobileChoreographyPlan): string[] {
  return [
    "Mobile and performance contract:",
    ...mobileChecklistLines(plan),
    `- Performance: LCP <= ${BLUEPRINT_LCP_MAX_MS} ms, CLS <= ${BLUEPRINT_CLS_MAX}, INP <= ${BLUEPRINT_INP_MAX_MS} ms.`,
    `- Performance: JS <= ${BLUEPRINT_JS_BUDGET_BYTES} bytes, CSS <= ${BLUEPRINT_CSS_BUDGET_BYTES} bytes, ambient video <= ${BLUEPRINT_VIDEO_BUDGET_BYTES} bytes each, GLB <= ${BLUEPRINT_GLB_BUDGET_BYTES} bytes each, initial transfer <= ${BLUEPRINT_INITIAL_TRANSFER_BUDGET_BYTES} bytes.`,
  ];
}

function webglRule(mode: WebglOnMobile): string {
  if (mode === "light") {
    return "A light WebGL scene may run on a narrow viewport only when it stays inside the phone budget.";
  }
  return "Drop heavy WebGL and GLB on narrow viewports and show the still fallback with live HTML.";
}
