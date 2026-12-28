/**
 * Transition motion style, agency-grade seam presets, and the motion
 * grammar that Imagine draws and Grok Build exports must keep.
 * Blueprint pictures and clips stay visual truth. They are never page assets.
 */

export type TransitionMotionMode = "consistent" | "per-seam";

export type TransitionPresetId =
  | "cinematic-dolly"
  | "refractive-glass"
  | "perspective-morph"
  | "kinetic-mask"
  | "spatial-orbit"
  | "custom";

export interface TransitionPreset {
  id: TransitionPresetId;
  label: string;
  direction: string;
  easing: string;
  motionDirection: string;
}

export interface TransitionMotionStyle {
  mode: TransitionMotionMode;
  preset: TransitionPresetId;
  custom: string;
  easing: string;
  motionDirection: string;
}

export interface SeamMotionOverride {
  preset?: TransitionPresetId;
  custom?: string;
}

export const TRANSITION_PRESETS: readonly TransitionPreset[] = [
  {
    id: "cinematic-dolly",
    label: "Cinematic Camera Dolly & Depth Pull",
    direction:
      "A cinematic camera dolly pulls through layered depth from the held scene into the next. Foreground planes separate, the lens breathes, and the arrival lands on a new composition rather than a flat dissolve.",
    easing: "cubic-bezier(0.22, 1, 0.36, 1)",
    motionDirection: "forward through depth",
  },
  {
    id: "refractive-glass",
    label: "Refractive Glass Wipe",
    direction:
      "A refractive glass pane travels across the held scene, bending light and type-safe negative space, then clears onto the next scene with the same palette and grain.",
    easing: "cubic-bezier(0.65, 0, 0.35, 1)",
    motionDirection: "lateral glass wipe",
  },
  {
    id: "perspective-morph",
    label: "3D Perspective Morph",
    direction:
      "The held scene tilts in 3D perspective and morphs its planes into the next scene. Shared edges stay continuous. No generic crossfade.",
    easing: "cubic-bezier(0.16, 1, 0.3, 1)",
    motionDirection: "perspective tilt into the next plane",
  },
  {
    id: "kinetic-mask",
    label: "Kinetic Mask & Light-Sweep Reveal",
    direction:
      "A kinetic mask cuts a designed aperture while a light-sweep reveals the next scene. The mask path is specific to the two locked pictures, not a stock wipe.",
    easing: "cubic-bezier(0.77, 0, 0.175, 1)",
    motionDirection: "masked reveal with a light sweep",
  },
  {
    id: "spatial-orbit",
    label: "Continuous Spatial Orbit",
    direction:
      "The camera orbits through shared space so the first scene leaves frame as the next scene arrives. Horizon, light, and materials stay continuous.",
    easing: "cubic-bezier(0.33, 0, 0.2, 1)",
    motionDirection: "continuous spatial orbit",
  },
];

export const DEFAULT_TRANSITION_MOTION: TransitionMotionStyle = {
  mode: "consistent",
  preset: "cinematic-dolly",
  custom: "",
  easing: "cubic-bezier(0.22, 1, 0.36, 1)",
  motionDirection: "forward through depth",
};

export function isTransitionMotionMode(value: string): value is TransitionMotionMode {
  return value === "consistent" || value === "per-seam";
}

export function isTransitionPresetId(value: string): value is TransitionPresetId {
  return (
    value === "cinematic-dolly" ||
    value === "refractive-glass" ||
    value === "perspective-morph" ||
    value === "kinetic-mask" ||
    value === "spatial-orbit" ||
    value === "custom"
  );
}

export function presetById(id: TransitionPresetId): TransitionPreset | null {
  return TRANSITION_PRESETS.find((preset) => preset.id === id) ?? null;
}

export function resolveTransitionDirection(
  style: TransitionMotionStyle,
  override: SeamMotionOverride | undefined,
  lockedSeamPrompt: string,
): { direction: string; easing: string; motionDirection: string; source: string } {
  if (style.mode === "per-seam") {
    const custom = override?.custom?.trim() ?? "";
    if (custom !== "") {
      return {
        direction: custom,
        easing: style.easing,
        motionDirection: style.motionDirection,
        source: "per-seam custom",
      };
    }
    const preset = override?.preset !== undefined ? presetById(override.preset) : null;
    if (preset !== null) {
      return {
        direction: preset.direction,
        easing: preset.easing,
        motionDirection: preset.motionDirection,
        source: preset.label,
      };
    }
    if (lockedSeamPrompt.trim() !== "") {
      return {
        direction: lockedSeamPrompt.trim(),
        easing: style.easing,
        motionDirection: style.motionDirection,
        source: "per-seam motion note",
      };
    }
  }
  if (style.preset === "custom" && style.custom.trim() !== "") {
    return {
      direction: style.custom.trim(),
      easing: style.easing,
      motionDirection: style.motionDirection,
      source: "site custom",
    };
  }
  const preset = presetById(style.preset) ?? presetById("cinematic-dolly");
  return {
    direction: preset?.direction ?? DEFAULT_TRANSITION_MOTION.custom,
    easing: style.mode === "consistent" ? style.easing : (preset?.easing ?? style.easing),
    motionDirection: style.mode === "consistent" ? style.motionDirection : (preset?.motionDirection ?? style.motionDirection),
    source: preset?.label ?? "Cinematic Camera Dolly & Depth Pull",
  };
}

export function transitionMotionPromptBlock(
  style: TransitionMotionStyle,
  override: SeamMotionOverride | undefined,
  lockedSeamPrompt: string,
): string {
  const resolved = resolveTransitionDirection(style, override, lockedSeamPrompt);
  const lines = [
    `Transition motion style: ${style.mode === "consistent" ? "Keep consistent animations" : "Use different animations per seam"}.`,
    `Motion source: ${resolved.source}.`,
    `Direction: ${resolved.direction}`,
  ];
  if (style.mode === "consistent") {
    lines.push(`Lock one primary easing curve: ${resolved.easing}.`);
    lines.push(`Lock one primary motion direction: ${resolved.motionDirection}.`);
  } else {
    lines.push(`This seam may use its own direction. Keep easing readable: ${resolved.easing}.`);
  }
  lines.push("This clip is a motion blueprint, not a background video.");
  return lines.join("\n");
}

export function motionGrammarMarkdown(style: TransitionMotionStyle): string {
  const consistent =
    style.mode === "consistent"
      ? [
          "Keep consistent animations is on.",
          `Primary easing: ${style.easing}.`,
          `Primary motion direction: ${style.motionDirection}.`,
          "Every seam follows that grammar unless reduced motion replaces it with a designed handover.",
        ]
      : [
          "Use different animations per seam is on.",
          "Each seam may carry its own preset or custom description.",
          "Do not invent a second signature scroll moment to cover a mismatched seam.",
        ];
  return [
    "## Motion grammar",
    "",
    ...consistent,
    "",
    "Apply scroll reveals to about 30 to 50 percent of sections. Do not reveal every section with the same entrance.",
    "Give the page one signature held or scroll-driven moment lasting 1 to 3 viewports. Fresh visual progression should arrive about every screen, and a held moment never exceeds 4 screens.",
    "Support real scene hand-offs: the next section may slide over a held scene, or a rounded-top curtain panel may overlap the previous scene.",
    "Keep live text at 3:1 contrast or better during background cross-fades and blends.",
    "Vary stagger delays organically. Do not use identical metronome intervals.",
    "",
    "## Photo and crop direction",
    "",
    "Place live text in quiet, low-detail zones of generated scenes.",
    "Emit a dedicated mobile crop directive. Do not blindly center-crop desktop art.",
    "Vary aspect ratios and sizes across multi-image sets.",
    "Do not use grey or empty gradient placeholder boxes.",
    "",
  ].join("\n");
}

export function photoDirectionPromptLines(): string[] {
  return [
    "Place any implied live-text area in a quiet, low-detail zone of the scene.",
    "Leave a dedicated mobile crop: keep the subject readable in a tall 9:16 crop, and do not rely on a blind center crop of the desktop frame.",
    "If the scene holds more than one picture, vary aspect ratios and sizes. Do not repeat identical tiles.",
    "No grey boxes, empty gradient placeholders, or blank frames.",
  ];
}

export function motionGrammarPromptLines(style: TransitionMotionStyle): string[] {
  const lines = [
    "Apply scroll reveals to about 30 to 50 percent of sections, never the same entrance on every section.",
    "Use one signature held or scroll-driven moment lasting 1 to 3 viewports, with fresh visual progression about every screen, and never hold past 4 screens.",
    "Hand off scenes with a held scene under a sliding next section, or a rounded-top curtain panel overlapping the previous scene.",
    "Keep live text at 3:1 contrast or better while backgrounds cross-fade.",
    "Vary stagger delays. Do not use identical metronome intervals.",
  ];
  if (style.mode === "consistent") {
    lines.unshift(
      `Keep consistent animations. Primary easing ${style.easing}. Primary motion direction: ${style.motionDirection}.`,
    );
  } else {
    lines.unshift("Use different animations per seam. Follow the locked seam direction for this handover.");
  }
  return lines;
}

export function parseTransitionMotion(raw: unknown): TransitionMotionStyle {
  const fallback = { ...DEFAULT_TRANSITION_MOTION };
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return fallback;
  const record = raw as Record<string, unknown>;
  const mode = typeof record.mode === "string" && isTransitionMotionMode(record.mode) ? record.mode : fallback.mode;
  const preset =
    typeof record.preset === "string" && isTransitionPresetId(record.preset) ? record.preset : fallback.preset;
  const custom = typeof record.custom === "string" ? record.custom : "";
  const named = presetById(preset);
  const easing =
    typeof record.easing === "string" && record.easing.trim() !== ""
      ? record.easing.trim()
      : (named?.easing ?? fallback.easing);
  const motionDirection =
    typeof record.motionDirection === "string" && record.motionDirection.trim() !== ""
      ? record.motionDirection.trim()
      : (named?.motionDirection ?? fallback.motionDirection);
  return { mode, preset, custom, easing, motionDirection };
}

export function parseSeamMotionOverride(raw: unknown): SeamMotionOverride | undefined {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return undefined;
  const record = raw as Record<string, unknown>;
  const override: SeamMotionOverride = {};
  if (typeof record.preset === "string" && isTransitionPresetId(record.preset)) override.preset = record.preset;
  if (typeof record.custom === "string" && record.custom.trim() !== "") override.custom = record.custom.trim();
  if (override.preset === undefined && override.custom === undefined) return undefined;
  return override;
}

export function transitionMotionKey(style: TransitionMotionStyle, override?: SeamMotionOverride): string {
  return [
    style.mode,
    style.preset,
    style.custom,
    style.easing,
    style.motionDirection,
    override?.preset ?? "",
    override?.custom ?? "",
  ].join("|");
}
