/**
 * Sample font pairings for the branding kit. Names only. No font files load here.
 */

import { TYPE_LIBRARY } from "./type-library.ts";

export interface FontPairingSample {
  id: number;
  display: string;
  body: string;
  sample: string;
}

export function sampleFontPairings(limit = 3): FontPairingSample[] {
  return TYPE_LIBRARY.filter((pair) => pair.deal === "default")
    .slice(0, limit)
    .map((pair) => ({
      id: pair.id,
      display: pair.display,
      body: pair.body,
      sample: `${pair.display} for headlines, ${pair.body} for body text.`,
    }));
}
