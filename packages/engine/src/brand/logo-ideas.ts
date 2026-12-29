/**
 * Logo ideas when the owner has no logo.
 * Offline runs write local SVG options. Live runs may call Imagine through
 * the caller's generator. The paid API stays off unless the caller opted in.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

export const LOGO_IDEAS_REL = ".hitchhiker/logo-ideas.json";
export const LOGO_KIT_REL = ".hitchhiker/brand/logo.svg";

export interface LogoOption {
  id: string;
  letter: string;
  title: string;
  caption: string;
  svg: string;
}

export interface LogoState {
  hasLogo: boolean;
  uploaded: boolean;
  options: LogoOption[];
  pickedId: string | null;
  refineNote: string;
  generation: number;
  saved: boolean;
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
      },
    ],
  };
  writeLogoIdeas(projectDir, state);
  writeFileSync(path.join(brand, "LOGO.txt"), `${assetId}\n`, "utf8");
  writeFileSync(path.join(brand, "logo-asset.json"), `${JSON.stringify({ assetId, file: `.hitchhiker/brand/${assetId}` }, null, 2)}\n`, "utf8");
  return state;
}

export function savedLogoFile(projectDir: string): string | null {
  const brand = path.join(projectDir, ".hitchhiker", "brand");
  for (const name of ["logo.svg", "logo.png", "logo.jpg", "logo.jpeg", "logo.webp"]) {
    const file = path.join(brand, name);
    if (existsSync(file)) return file;
  }
  return null;
}

function logoExtension(fileName: string): string {
  const leaf = fileName.split(/[/\\]/).pop() ?? "";
  const dot = leaf.lastIndexOf(".");
  if (dot <= 0) return "";
  const ext = leaf.slice(dot + 1).toLowerCase();
  if (ext === "jpeg") return "jpg";
  return ["svg", "png", "jpg", "webp"].includes(ext) ? ext : "";
}

export function makeLogoIdeas(brandName: string, generation = 1, refineNote = ""): LogoOption[] {
  const name = brandName.trim() === "" ? "Studio" : brandName.trim();
  const simpler = /\bsimpler|simple|plain\b/i.test(refineNote);
  const letters = ["A", "B", "C"];
  const titles = simpler
    ? ["Wordmark", "Small mark", "Name only"]
    : ["Wordmark", "Tree mark", "Hill and sun"];
  const captions = simpler
    ? ["A plain name with no extra drawing", "One small mark beside the name", "The name set in one weight"]
    : ["Simple serif name", "A small tree above the name", "Land, hills and a rising sun"];
  return titles.map((title, index) => ({
    id: `logo-${generation}-${index + 1}`,
    letter: letters[index] ?? "A",
    title: `${letters[index] ?? "A"} · ${title}`,
    caption: captions[index] ?? title,
    svg: logoSvg(name, index, simpler, generation),
  }));
}

export function startLogoIdeas(projectDir: string, brandName: string): LogoState {
  const options = makeLogoIdeas(brandName, 1);
  persistOptionFiles(projectDir, options);
  return writeLogoIdeas(projectDir, {
    ...emptyLogo(),
    options,
    generation: 1,
  });
}

export function showMoreLogoIdeas(projectDir: string, brandName: string): LogoState {
  const current = readLogoIdeas(projectDir);
  const generation = current.generation + 1;
  const options = makeLogoIdeas(brandName, generation, current.refineNote);
  persistOptionFiles(projectDir, options);
  return writeLogoIdeas(projectDir, { ...current, options, pickedId: null, generation, saved: false });
}

export function pickLogo(projectDir: string, id: string): LogoState {
  const current = readLogoIdeas(projectDir);
  const picked = current.options.find((option) => option.id === id);
  if (picked === undefined) return current;
  return writeLogoIdeas(projectDir, { ...current, pickedId: id });
}

export function refineLogo(projectDir: string, brandName: string, note: string): LogoState {
  const current = readLogoIdeas(projectDir);
  const generation = current.generation + 1;
  const options = makeLogoIdeas(brandName, generation, note);
  persistOptionFiles(projectDir, options);
  return writeLogoIdeas(projectDir, {
    ...current,
    options,
    pickedId: options[0]?.id ?? null,
    refineNote: note.trim(),
    generation,
    saved: false,
  });
}

export function savePickedLogo(projectDir: string): LogoState {
  const current = readLogoIdeas(projectDir);
  const picked = current.options.find((option) => option.id === current.pickedId);
  if (picked === undefined) return current;
  mkdirSync(path.join(projectDir, ".hitchhiker", "brand"), { recursive: true });
  if (picked.svg !== "") {
    writeFileSync(path.join(projectDir, LOGO_KIT_REL), picked.svg, "utf8");
  }
  return writeLogoIdeas(projectDir, { ...current, saved: true, hasLogo: true });
}

export function paidApiAllowed(optIn: boolean): boolean {
  return optIn === true;
}

export function logoImaginePrompts(brandName: string, refineNote = ""): string[] {
  const name = brandName.trim() === "" ? "the studio" : brandName.trim();
  const simpler = /\bsimpler|simple|plain\b/i.test(refineNote);
  if (simpler) {
    return [
      `A plain wordmark for ${name}, one weight, no extra drawing, flat, no mockup`,
      `A small mark beside the name ${name}, one color, flat, no mockup`,
      `The name ${name} set simply, generous space, flat, no mockup`,
    ];
  }
  return [
    `A simple serif wordmark for ${name}, calm and spacious, flat, no mockup`,
    `A small tree mark above the name ${name}, land and quiet, flat, no mockup`,
    `A hill and rising sun mark for ${name}, land and open sky, flat, no mockup`,
  ];
}

export function recordImagineLogo(projectDir: string, id: string, svgOrNote: string): LogoState {
  const current = readLogoIdeas(projectDir);
  const options = current.options.map((option) => (option.id === id ? { ...option, svg: svgOrNote, caption: "Made with Grok Imagine" } : option));
  return writeLogoIdeas(projectDir, { ...current, options });
}

function persistOptionFiles(projectDir: string, options: readonly LogoOption[]): void {
  const dir = path.join(projectDir, ".hitchhiker", "logo-ideas");
  mkdirSync(dir, { recursive: true });
  for (const option of options) {
    writeFileSync(path.join(dir, `${option.id}.svg`), option.svg, "utf8");
  }
}

function logoSvg(name: string, index: number, simpler: boolean, generation: number): string {
  const safe = escapeXml(name);
  const mark =
    simpler || index === 0
      ? ""
      : index === 1
        ? `<polygon points="160,28 184,78 136,78" fill="#1d7a43"/>`
        : `<path d="M70 92 Q160 28 250 92" fill="none" stroke="#1d7a43" stroke-width="6"/><circle cx="160" cy="48" r="14" fill="#c4a15a"/>`;
  const weight = simpler ? 500 : 600;
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180" role="img" aria-label="${safe} logo idea ${generation}-${index + 1}">
  <rect width="320" height="180" fill="#ffffff"/>
  ${mark}
  <text x="160" y="${mark === "" ? 100 : 128}" text-anchor="middle" font-family="Georgia, serif" font-size="28" font-weight="${weight}" fill="#17191c">${safe}</text>
</svg>
`;
}

function escapeXml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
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
      if (typeof row.id !== "string" || typeof row.svg !== "string") return [];
      return [
        {
          id: row.id,
          letter: typeof row.letter === "string" ? row.letter : "A",
          title: typeof row.title === "string" ? row.title : row.id,
          caption: typeof row.caption === "string" ? row.caption : "",
          svg: row.svg,
        },
      ];
    }),
    pickedId: typeof record.pickedId === "string" ? record.pickedId : null,
    refineNote: typeof record.refineNote === "string" ? record.refineNote : "",
    generation: typeof record.generation === "number" ? record.generation : 0,
    saved: record.saved === true,
  };
}
