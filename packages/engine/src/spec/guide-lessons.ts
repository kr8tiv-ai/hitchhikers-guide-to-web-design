/**
 * Engine-level lessons that apply to every project the Guide builds.
 * Project lessons stay in .hitchhiker/lessons. These never write DESIGN.md.
 */

export interface GuideLesson {
  ruleId: string;
  sectionKind: string;
  note: string;
}

export const GUIDE_LESSONS: readonly GuideLesson[] = [
  {
    ruleId: "plate.baked-text",
    sectionKind: "*",
    note: "Background plates stay free of interface, text, letters, logos, and cards.",
  },
  {
    ruleId: "motion.fade-on-screen",
    sectionKind: "*",
    note: "A subject leaves by camera move or occlusion, not by fading while still on screen.",
  },
  {
    ruleId: "lighting.separation",
    sectionKind: "*",
    note: "Keep the main subject readable against the background around it.",
  },
];
