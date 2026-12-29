/**
 * Every base question feeds the Site Brief or another named builder input.
 * A question that would not change the build is not asked.
 */

export const BUILDER_INPUTS: Readonly<Record<string, readonly string[]>> = {
  "Q-01": ["SITE-BRIEF.md#session", "PROJECT.md#who", "branding kit name", "page title"],
  "Q-02": ["SITE-BRIEF.md#goal", "SITE-BRIEF.md#offer", "PROJECT.md#what"],
  "Q-03": ["SITE-BRIEF.md#offer", "branding kit voice"],
  "Q-04": ["SITE-BRIEF.md#exists", "SITE-BRIEF.md#logo", "ASSETS.md"],
  "Q-05": ["SITE-BRIEF.md#visitor", "PROJECT.md#audience"],
  "Q-06": ["SITE-BRIEF.md#action"],
  "Q-07": ["SITE-BRIEF.md#pages", "section lineup"],
  "Q-08": ["SITE-BRIEF.md#goal"],
  "Q-09": ["SITE-BRIEF.md#pages"],
  "Q-10": ["SITE-BRIEF.md#features", "accounts and listings plan", "backend connection"],
  "Q-11": ["SITE-BRIEF.md#cadence"],
  "Q-12": ["SITE-BRIEF.md#languages"],
  "Q-13": ["SITE-BRIEF.md#imagery", "ASSETS.md", "copy source"],
  "Q-14": ["SITE-BRIEF.md#vibe", "style world"],
  "Q-15": ["SITE-BRIEF.md#vibe", "branding kit personality"],
  "Q-16": ["SITE-BRIEF.md#vibe", "branding kit light"],
  "Q-17": ["SITE-BRIEF.md#palette"],
  "Q-18": ["SITE-BRIEF.md#references"],
  "Q-19": ["branding kit typography"],
  "Q-20": ["signature moment", "VISUAL-DIRECTION.md"],
  "Q-21": ["SITE-BRIEF.md#motion", "MOTION.md#families", "media plan motion"],
  "Q-22": ["SITE-BRIEF.md#imagery", "hero film slot", "Imagine jobs", "media plan video"],
  "Q-22a": ["SITE-BRIEF.md#imagery", "hero film slot", "opening video subject"],
  "Q-23": ["copy source", "VOICE.md"],
  "Q-24": ["SITE-BRIEF.md#limits", "SITE-BRIEF.md#hosting", "legal pages"],
  "Q-24a": ["SITE-BRIEF.md#limits"],
};
