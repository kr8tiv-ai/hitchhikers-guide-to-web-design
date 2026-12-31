/**
 * Logo ideas when the owner has no logo.
 * The desk draws each idea with Grok Imagine. This module stores the prompts,
 * the returned pictures, and the saved brand-kit file.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

export const LOGO_IDEAS_REL = ".hitchhiker/logo-ideas.json";
export const LOGO_KIT_REL = ".hitchhiker/brand/logo.svg";

export interface LogoBrief {
  brandName: string;
  business: string;
  taste: string;
  colors: string;
}

export interface LogoOption {
  id: string;
  letter: string;
  title: string;
  caption: string;
  svg: string;
  prompt: string;
  imageRel: string;
  status: "loading" | "ready" | "failed";
}

export interface LogoState {
  hasLogo: boolean;
  uploaded: boolean;
  options: LogoOption[];
  pickedId: string | null;
  refineNote: string;
  generation: number;
  saved: boolean;
  imagineError: string;
}

export function emptyLogo(): LogoState {
  return {
    hasLogo: false,
    uploaded: false,
    options: [],
    pickedId: null,
    refineNote: "",
    generation: 0,
    saved: false,
    imagineError: "",
  };
}

export function readLogoIdeas(projectDir: string): LogoState {
  const file = path.join(projectDir, LOGO_IDEAS_REL);
  if (!existsSync(file)) return emptyLogo();
  try {
    return parseLogo(JSON.parse(readFileSync(file, "utf8"))) ?? emptyLogo();
  } catch {
    return emptyLogo();
  }
}

export function writeLogoIdeas(projectDir: string, state: LogoState): LogoState {
  mkdirSync(path.join(projectDir, ".hitchhiker"), { recursive: true });
  writeFileSync(path.join(projectDir, LOGO_IDEAS_REL), `${JSON.stringify(state, null, 2)}\n`, "utf8");
  return state;
}

export function ownerHasLogo(answer: string): boolean {
  const text = answer.toLowerCase();
  if (/\b(?:no logo|do not have a logo|starting from nothing|i do not have a logo)\b/.test(text)) return false;
  return /\b(?:i have a logo|uploaded a logo|logo file)\b/.test(text);
}

export function useUploadedLogo(projectDir: string, fileName: string, bytes?: Buffer): LogoState {
  if (bytes === undefined || bytes.length === 0) {
    throw new Error("The uploaded logo file is empty.");
  }
  const ext = logoExtension(fileName);
  if (ext === "") throw new Error("That logo file type is not allowed.");
  const brand = path.join(projectDir, ".hitchhiker", "brand");
  mkdirSync(brand, { recursive: true });
  const assetId = `logo.${ext}`;
  writeFileSync(path.join(brand, assetId), bytes);
  if (ext === "svg") writeFileSync(path.join(projectDir, LOGO_KIT_REL), bytes);
  const state: LogoState = {
    ...emptyLogo(),
    hasLogo: true,
    uploaded: true,
    pickedId: assetId,
    saved: true,
    options: [
      {
        id: assetId,
        letter: "A",
        title: "Uploaded logo",
        caption: "Saved",
        svg: ext === "svg" ? bytes.toString("utf8") : "",
        prompt: "",
        imageRel: `.hitchhiker/brand/${assetId}`,
        status: "ready",
      },
    ],
  };
  writeLogoIdeas(projectDir, state);
  writeFileSync(path.join(brand, "LOGO.txt"), `${assetId}\n`, "utf8");
  writeFileSync(path.join(brand, "logo-asset.json"), `${JSON.stringify({ assetId, file: `.hitchhiker/brand/${assetId}` }, null, 2)}\n`, "utf8");
  return state;
}

export function savedLogoFile(projectDir: string): string | null {
  // Changing formats leaves the previous file in the kit.
  const fromAsset = logoFileFromAssetRecord(projectDir);
  if (fromAsset !== null) return fromAsset;
  const brand = path.join(projectDir, ".hitchhiker", "brand");
  for (const name of ["logo.svg", "logo.png", "logo.jpg", "logo.jpeg", "logo.webp"]) {
    const file = path.join(brand, name);
    if (existsSync(file)) return file;
  }
  const fromIntake = logoFileFromIntake(projectDir);
  if (fromIntake !== null) return fromIntake;
  return logoFileFromQuestionUploads(projectDir);
}

const LOGO_FILE_EXT = /\.(?:svg|png|jpe?g|webp)$/i;
const LOGO_QUESTION_FOLDERS = ["Q-04", "Q-04a", "DP-0.4", "DP-1.1"] as const;

function logoFileFromAssetRecord(projectDir: string): string | null {
  const record = path.join(projectDir, ".hitchhiker", "brand", "logo-asset.json");
  if (!existsSync(record)) return null;
  try {
    const parsed: unknown = JSON.parse(readFileSync(record, "utf8"));
    if (typeof parsed !== "object" || parsed === null) return null;
    const file = (parsed as { file?: unknown }).file;
    if (typeof file !== "string" || file.trim() === "") return null;
    return existingLogoInside(projectDir, file);
  } catch {
    return null;
  }
}

function logoFileFromIntake(projectDir: string): string | null {
  const intake = path.join(projectDir, ".hitchhiker", "brand", "logo-intake.json");
  if (!existsSync(intake)) return null;
  try {
    const parsed: unknown = JSON.parse(readFileSync(intake, "utf8"));
    if (typeof parsed !== "object" || parsed === null) return null;
    const safeName = (parsed as { safeName?: unknown }).safeName;
    if (typeof safeName !== "string" || safeName.trim() === "") return null;
    return existingLogoInside(projectDir, path.posix.join(".hitchhiker", "uploads", safeName.replace(/\\/g, "/")));
  } catch {
    return null;
  }
}

function logoFileFromQuestionUploads(projectDir: string): string | null {
  const uploads = path.join(projectDir, ".hitchhiker", "uploads");
  for (const folder of LOGO_QUESTION_FOLDERS) {
    const dir = path.join(uploads, folder);
    if (!existsSync(dir)) continue;
    let names: string[] = [];
    try {
      names = readdirSync(dir);
    } catch {
      continue;
    }
    for (const name of names.sort()) {
      if (!LOGO_FILE_EXT.test(name)) continue;
      const found = existingLogoInside(projectDir, path.posix.join(".hitchhiker", "uploads", folder, name));
      if (found !== null) return found;
    }
  }
  return null;
}

function existingLogoInside(projectDir: string, rel: string): string | null {
  const cleaned = rel.replace(/\\/g, "/").replace(/^\/+/, "");
  if (cleaned === "" || cleaned.includes("\0") || cleaned.split("/").includes("..")) return null;
  if (!LOGO_FILE_EXT.test(cleaned)) return null;
  const root = path.resolve(projectDir);
  const file = path.resolve(root, cleaned);
  const relative = path.relative(root, file);
  if (relative === "" || relative.startsWith("..") || path.isAbsolute(relative)) return null;
  return existsSync(file) ? file : null;
}

function logoExtension(fileName: string): string {
  const leaf = fileName.split(/[/\\]/).pop() ?? "";
  const dot = leaf.lastIndexOf(".");
  if (dot <= 0) return "";
  const ext = leaf.slice(dot + 1).toLowerCase();
  if (ext === "jpeg") return "jpg";
  return ["svg", "png", "jpg", "webp"].includes(ext) ? ext : "";
}

export function logoBriefFromAnswers(
  answers: ReadonlyArray<{ id: string; value?: string }>,
  taste = "",
): LogoBrief {
  const value = (id: string): string => answers.find((answer) => answer.id === id)?.value?.trim() ?? "";
  return {
    brandName: value("Q-01") || "your site",
    business: value("Q-02") || value("Q-06") || "this business",
    taste: taste || value("Q-15") || value("Q-14") || "calm and clear",
    colors: value("Q-17") || "the colours already chosen",
  };
}

export function makeLogoIdeas(brief: LogoBrief, generation = 1, refineNote = ""): LogoOption[] {
  const prompts = logoImaginePrompts(brief, refineNote, generation);
  const letters = ["A", "B", "C"];
  return prompts.map((prompt, index) => {
    const letter = letters[index] ?? "A";
    return {
      id: `logo-${generation}-${index + 1}`,
      letter,
      title: `${letter} · ${logoTitle(brief, generation, index, refineNote)}`,
      caption: logoCaption(brief, generation, index, refineNote),
      svg: "",
      prompt,
      imageRel: `.hitchhiker/logo-ideas/logo-${generation}-${index + 1}.png`,
      status: "loading" as const,
    };
  });
}

export function startLogoIdeas(projectDir: string, brief: LogoBrief | string): LogoState {
  const resolved = typeof brief === "string" ? { brandName: brief, business: brief, taste: "", colors: "" } : brief;
  const options = makeLogoIdeas(resolved, 1);
  return writeLogoIdeas(projectDir, {
    ...emptyLogo(),
    options,
    generation: 1,
  });
}

export function showMoreLogoIdeas(projectDir: string, brief: LogoBrief | string): LogoState {
  const resolved = typeof brief === "string" ? { brandName: brief, business: brief, taste: "", colors: "" } : brief;
  const current = readLogoIdeas(projectDir);
  const generation = current.generation + 1;
  const options = makeLogoIdeas(resolved, generation, current.refineNote);
  return writeLogoIdeas(projectDir, { ...current, options, pickedId: null, generation, saved: false, imagineError: "" });
}

export function pickLogo(projectDir: string, id: string): LogoState {
  const current = readLogoIdeas(projectDir);
  const picked = current.options.find((option) => option.id === id);
  if (picked === undefined) return current;
  return writeLogoIdeas(projectDir, { ...current, pickedId: id });
}

export function refineLogo(projectDir: string, brief: LogoBrief | string, note: string): LogoState {
  const resolved = typeof brief === "string" ? { brandName: brief, business: brief, taste: "", colors: "" } : brief;
  const current = readLogoIdeas(projectDir);
  const generation = current.generation + 1;
  const words = note.trim();
  const options = makeLogoIdeas(resolved, generation, words);
  return writeLogoIdeas(projectDir, {
    ...current,
    options,
    pickedId: null,
    refineNote: words,
    generation,
    saved: false,
    imagineError: "",
  });
}

export function recordImagineLogo(projectDir: string, id: string, bytes: Buffer, ext = "png"): LogoState {
  const current = readLogoIdeas(projectDir);
  const safeExt = ext === "jpg" || ext === "jpeg" || ext === "webp" || ext === "svg" ? ext : "png";
  const rel = `.hitchhiker/logo-ideas/${id}.${safeExt === "jpeg" ? "jpg" : safeExt}`;
  mkdirSync(path.join(projectDir, ".hitchhiker", "logo-ideas"), { recursive: true });
  writeFileSync(path.join(projectDir, rel), bytes);
  const options = current.options.map((option) =>
    option.id === id
      ? { ...option, imageRel: rel, status: "ready" as const, caption: "Made with Grok Imagine", svg: safeExt === "svg" ? bytes.toString("utf8") : "" }
      : option,
  );
  return writeLogoIdeas(projectDir, { ...current, options, imagineError: "" });
}

export function failLogoImagine(projectDir: string, message: string): LogoState {
  const current = readLogoIdeas(projectDir);
  const options = current.options.map((option) => (option.status === "ready" ? option : { ...option, status: "failed" as const }));
  return writeLogoIdeas(projectDir, { ...current, options, imagineError: message });
}

/**
 * Put failed logo ideas back to loading with the same prompts.
 * A later Imagine run can draw them again. Ready pictures stay ready.
 */
export function retryLogoImagine(projectDir: string): LogoState {
  const current = readLogoIdeas(projectDir);
  const options = current.options.map((option) =>
    option.status === "failed" ? { ...option, status: "loading" as const } : option,
  );
  return writeLogoIdeas(projectDir, { ...current, options, imagineError: "" });
}

export function logoIdeasFailed(state: LogoState): boolean {
  return state.imagineError !== "" || state.options.some((option) => option.status === "failed");
}

export function logoIdeasPending(state: LogoState): boolean {
  return state.options.some((option) => option.status === "loading");
}

export function savePickedLogo(projectDir: string): LogoState {
  const current = readLogoIdeas(projectDir);
  const picked = current.options.find((option) => option.id === current.pickedId);
  if (picked === undefined) return current;
  const source = picked.imageRel === "" ? "" : path.join(projectDir, picked.imageRel);
  if (source === "" || !existsSync(source)) {
    throw new Error("That logo picture is not ready yet.");
  }
  const brand = path.join(projectDir, ".hitchhiker", "brand");
  mkdirSync(brand, { recursive: true });
  const ext = path.extname(source).slice(1).toLowerCase() || "png";
  const destName = ext === "svg" ? "logo.svg" : `logo.${ext === "jpeg" ? "jpg" : ext}`;
  const bytes = readFileSync(source);
  writeFileSync(path.join(brand, destName), bytes);
  if (destName === "logo.svg") writeFileSync(path.join(projectDir, LOGO_KIT_REL), bytes);
  writeFileSync(path.join(brand, "LOGO.txt"), `${destName}\n`, "utf8");
  writeFileSync(
    path.join(brand, "logo-asset.json"),
    `${JSON.stringify({ assetId: destName, file: `.hitchhiker/brand/${destName}` }, null, 2)}\n`,
    "utf8",
  );
  return writeLogoIdeas(projectDir, { ...current, saved: true, hasLogo: true });
}

export function paidApiAllowed(optIn: boolean): boolean {
  return optIn === true;
}

export function logoImaginePrompts(brief: LogoBrief | string, refineNote = "", generation = 1): string[] {
  const resolved = typeof brief === "string" ? { brandName: brief, business: brief, taste: "", colors: "" } : brief;
  const name = resolved.brandName.trim() === "" ? "the studio" : resolved.brandName.trim();
  const business = resolved.business.trim() === "" ? "this business" : resolved.business.trim();
  const taste = resolved.taste.trim() === "" ? "calm and clear" : resolved.taste.trim();
  const colors = resolved.colors.trim() === "" ? "a restrained palette" : resolved.colors.trim();
  const change = refineNote.trim() === "" ? "" : ` Change requested: ${refineNote.trim()}.`;
  const concepts = logoConcepts(business, generation);
  return concepts.map(
    (concept) =>
      `Logo for ${name}, a business that does ${business}. ${concept}. Taste: ${taste}. Colours: ${colors}.${change} Flat logo on a plain background, no mockup, no photograph, no extra slogan.`,
  );
}

function logoConcepts(business: string, generation: number): string[] {
  const sets = [
    ["a wordmark with the business name", "a small emblem drawn from the work itself", "a monogram beside the name"],
    ["a stacked name with generous space", "one line icon of the main offer", "initials inside a simple shape"],
    ["a quiet serif name", "a geometric mark and the name", "a badge that names the place or trade"],
  ];
  const chosen = sets[(Math.max(generation, 1) - 1) % sets.length] ?? sets[0] ?? [];
  const hint = business.split(/\s+/).slice(0, 6).join(" ");
  return chosen.map((concept) => `${concept}, referring to ${hint}`);
}

function logoTitle(brief: LogoBrief, generation: number, index: number, refineNote: string): string {
  const titles = [
    ["Wordmark", "Emblem", "Monogram"],
    ["Stacked name", "Offer icon", "Initials"],
    ["Serif name", "Geometric mark", "Trade badge"],
  ];
  const row = titles[(Math.max(generation, 1) - 1) % titles.length] ?? titles[0] ?? [];
  const base = row[index] ?? "Logo";
  return refineNote.trim() === "" ? base : `${base}, revised`;
}

function logoCaption(brief: LogoBrief, generation: number, index: number, refineNote: string): string {
  const business = brief.business.trim() === "" ? "this business" : brief.business.trim();
  if (refineNote.trim() !== "") return `Redrawn from your words: ${refineNote.trim()}`;
  return `Idea ${index + 1} for ${business}. Set ${generation}.`;
}

function parseLogo(value: unknown): LogoState | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (!Array.isArray(record.options)) return null;
  return {
    hasLogo: record.hasLogo === true,
    uploaded: record.uploaded === true,
    options: record.options.flatMap((item) => {
      if (typeof item !== "object" || item === null) return [];
      const row = item as Record<string, unknown>;
      if (typeof row.id !== "string") return [];
      const status = row.status === "ready" || row.status === "failed" || row.status === "loading" ? row.status : "loading";
      return [
        {
          id: row.id,
          letter: typeof row.letter === "string" ? row.letter : "A",
          title: typeof row.title === "string" ? row.title : row.id,
          caption: typeof row.caption === "string" ? row.caption : "",
          svg: typeof row.svg === "string" ? row.svg : "",
          prompt: typeof row.prompt === "string" ? row.prompt : "",
          imageRel: typeof row.imageRel === "string" ? row.imageRel : "",
          status,
        },
      ];
    }),
    pickedId: typeof record.pickedId === "string" ? record.pickedId : null,
    refineNote: typeof record.refineNote === "string" ? record.refineNote : "",
    generation: typeof record.generation === "number" ? record.generation : 0,
    saved: record.saved === true,
    imagineError: typeof record.imagineError === "string" ? record.imagineError : "",
  };
}
