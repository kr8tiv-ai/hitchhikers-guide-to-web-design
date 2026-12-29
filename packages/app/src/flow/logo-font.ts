/**
 * Desk helpers for logo retry, a saved brand logo, and font pairing picks.
 * Imagine drawing stays in flow-imagine. These helpers do not call Grok.
 */

import {
  readLogoIdeas,
  sampleFontPairings,
  savedLogoFile,
  writeLogoIdeas,
  type LogoState,
} from "@hitchhiker/engine";

export interface FontPairingChoice {
  id: number;
  display: string;
  body: string;
  sample: string;
}

export function logoIdeasFailed(state: LogoState): boolean {
  return state.imagineError !== "" || state.options.some((option) => option.status === "failed");
}

/**
 * Put failed logo ideas back to loading with the same prompts.
 * flow-desk can call this, then schedule Imagine again.
 */
export function retryLogoImagine(projectDir: string): LogoState {
  const current = readLogoIdeas(projectDir);
  const options = current.options.map((option) =>
    option.status === "failed" ? { ...option, status: "loading" as const } : option,
  );
  return writeLogoIdeas(projectDir, { ...current, options, imagineError: "" });
}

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
