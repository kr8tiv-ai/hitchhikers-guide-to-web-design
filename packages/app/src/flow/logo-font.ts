/**
 * Desk helpers for logo retry, a saved brand logo, and font pairing picks.
 * Imagine drawing stays in flow-imagine. These helpers do not call Grok.
 */

import {
  logoIdeasFailed,
  retryLogoImagine,
  sampleFontPairings,
  savedLogoFile,
} from "@hitchhiker/engine";

export interface FontPairingChoice {
  id: number;
  display: string;
  body: string;
  sample: string;
}

export { logoIdeasFailed, retryLogoImagine };

export function savedBrandLogo(projectDir: string): string | null {
  return savedLogoFile(projectDir);
}

export function stableFontPairings(): FontPairingChoice[] {
  return sampleFontPairings();
}

export function fontPairingById(id: string): FontPairingChoice | undefined {
  const wanted = id.trim();
  return sampleFontPairings().find((pair) => String(pair.id) === wanted);
}
