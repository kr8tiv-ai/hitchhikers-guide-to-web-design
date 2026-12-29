/**
 * Clean section photographs for the chat site build.
 * Each chosen section gets a narrow media call. A failed call falls back
 * to a crop of the chosen design so the layout step can place a real file.
 */

import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { resolveGrokCommand } from "../ai/grok-cli.ts";
import { hiddenChildOptions } from "../hidden-child.ts";
import { compileApprovedBuildInputs, type ApprovedSectionInput } from "./approved-build-inputs.ts";
import { readSectionMedia, type SectionMediaChoice } from "./section-media.ts";

export const CHAT_MEDIA_TURN_CAP = 8;
export const CHAT_SECTION_PHOTO_DIR = "public/sections";

export interface ChatMediaRequest {
  projectDir: string;
  sectionId: string;
  designImage: string;
  photos: string[];
  prompt: string;
}

export type ChatMediaRunner = (request: ChatMediaRequest) => Promise<boolean>;

let mediaRunner: ChatMediaRunner | null = null;

export function setChatMediaRunner(next: ChatMediaRunner | null): void {
  mediaRunner = next;
}

export function chatSectionPhotoCount(section: ApprovedSectionInput): number {
  const text = `${section.id} ${section.title} ${section.description}`.toLowerCase();
  if (section.id === "menu" || /\b(grid|gallery|pictures|photos)\b/.test(text)) return 4;
  return 1;
}

export function chatSectionPhotoRels(section: ApprovedSectionInput): string[] {
  const count = chatSectionPhotoCount(section);
  return Array.from({ length: count }, (_, index) => `${CHAT_SECTION_PHOTO_DIR}/${section.id}-${index + 1}.webp`);
}

export function chatSectionPhotosReady(projectDir: string, section: ApprovedSectionInput): boolean {
  return chatSectionPhotoRels(section).every((rel) => existsSync(path.join(projectDir, rel)));
}

export function chatSectionVideoRel(projectDir: string, sectionId: string): string {
  for (const ext of [".mp4", ".webm", ".mov"]) {
    const rel = `${CHAT_SECTION_PHOTO_DIR}/${sectionId}-bg${ext}`;
    if (existsSync(path.join(projectDir, rel))) return rel;
  }
  return "";
}

/** Produce every chosen section's photos. Section calls run together. */
export async function prepareChatSectionMedia(projectDir: string, live: boolean): Promise<void> {
  const inputs = compileApprovedBuildInputs(projectDir);
  mkdirSync(path.join(projectDir, "public", "sections"), { recursive: true });
  const choices = readSectionMedia(projectDir);
  const uploads = interviewMediaUploads(projectDir);
  const used = new Set<string>();
  const pending: ApprovedSectionInput[] = [];
  for (const section of inputs.sections) {
    const choice = choices[section.id];
    if (choice !== undefined && placeChosenMedia(projectDir, section, choice)) {
      if (!chatSectionPhotosReady(projectDir, section)) pending.push(section);
      continue;
    }
    const upload = uploads.find((row) => !used.has(row.file));
    if (upload !== undefined && placeChosenMedia(projectDir, section, upload)) {
      used.add(upload.file);
      if (!chatSectionPhotosReady(projectDir, section)) pending.push(section);
      continue;
    }
    pending.push(section);
  }
  await Promise.all(pending.map((section) => produceSectionPhotos(projectDir, section, live)));
}

function placeChosenMedia(projectDir: string, section: ApprovedSectionInput, choice: SectionMediaChoice): boolean {
  const source = path.join(projectDir, choice.file);
  if (!existsSync(source) || !statSync(source).isFile()) return false;
  const photos = chatSectionPhotoRels(section);
  const poster = path.join(projectDir, photos[0] ?? `${CHAT_SECTION_PHOTO_DIR}/${section.id}-1.webp`);
  mkdirSync(path.dirname(poster), { recursive: true });
  if (choice.kind === "video") {
    const ext = path.extname(source).toLowerCase() || ".mp4";
    const dest = path.join(projectDir, "public", "sections", `${section.id}-bg${ext === ".mov" ? ".mp4" : ext}`);
    if (ext === ".mov") {
      const converted = spawnSync(
        "ffmpeg",
        ["-hide_banner", "-loglevel", "error", "-y", "-i", source, "-an", "-c:v", "libx264", "-pix_fmt", "yuv420p", dest],
        { encoding: "utf8" },
      );
      if (converted.status !== 0 || !existsSync(dest)) cpSync(source, dest);
    } else {
      cpSync(source, dest);
    }
    writePoster(source, poster);
    return existsSync(dest) && existsSync(poster);
  }
  convertToWebp(source, poster);
  if (!existsSync(poster)) cpSync(source, poster);
  return existsSync(poster);
}

function interviewMediaUploads(projectDir: string): SectionMediaChoice[] {
  const found: SectionMediaChoice[] = [];
  const seen = new Set<string>();
  const q22 = path.join(projectDir, ".hitchhiker", "uploads", "Q-22");
  for (const abs of listMediaFiles(q22)) {
    const rel = path.relative(projectDir, abs).split(path.sep).join("/");
    if (seen.has(rel)) continue;
    seen.add(rel);
    found.push({ kind: videoExt(abs) ? "video" : "image", file: rel });
  }
  const uploads = path.join(projectDir, ".hitchhiker", "uploads");
  if (existsSync(uploads)) {
    for (const entry of readdirSync(uploads, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const abs = path.join(uploads, entry.name);
      if (!videoExt(abs)) continue;
      const rel = path.relative(projectDir, abs).split(path.sep).join("/");
      if (seen.has(rel)) continue;
      seen.add(rel);
      found.push({ kind: "video", file: rel });
    }
  }
  return found;
}

function listMediaFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  let entries: import("node:fs").Dirent[];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  for (const entry of entries) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "generated" || entry.name === "node_modules") continue;
      out.push(...listMediaFiles(abs));
      continue;
    }
    if (!entry.isFile()) continue;
    if (videoExt(abs) || imageExt(abs)) out.push(abs);
  }
  return out.sort();
}

function videoExt(file: string): boolean {
  return [".mp4", ".webm", ".mov", ".m4v"].includes(path.extname(file).toLowerCase());
}

function imageExt(file: string): boolean {
  return [".png", ".jpg", ".jpeg", ".webp", ".gif"].includes(path.extname(file).toLowerCase());
}

function writePoster(source: string, dest: string): void {
  spawnSync(
    "ffmpeg",
    ["-hide_banner", "-loglevel", "error", "-y", "-i", source, "-frames:v", "1", dest],
    { encoding: "utf8" },
  );
  if (!existsSync(dest)) writeFallbackPixel(dest);
}

async function produceSectionPhotos(projectDir: string, section: ApprovedSectionInput, live: boolean): Promise<void> {
  const photos = chatSectionPhotoRels(section).filter((rel) => !existsSync(path.join(projectDir, rel)));
  if (photos.length === 0) return;
  const designImage = section.image === "" ? "" : path.join(projectDir, section.image);
  const prompt = mediaPrompt(section, photos);
  let produced = false;
  if (mediaRunner !== null) {
    produced = await mediaRunner({ projectDir, sectionId: section.id, designImage, photos, prompt }).catch(() => false);
  } else if (live) {
    produced = await spawnLiveMedia(projectDir, section, designImage, photos, prompt).catch(() => false);
  }
  normalizePhotos(projectDir, photos);
  if (produced && photos.every((rel) => existsSync(path.join(projectDir, rel)))) return;
  const all = chatSectionPhotoRels(section);
  for (const rel of photos) {
    const dest = path.join(projectDir, rel);
    if (existsSync(dest)) continue;
    cropDesignPhoto(designImage, dest, all.indexOf(rel), all.length);
  }
}

function mediaPrompt(section: ApprovedSectionInput, photos: readonly string[]): string {
  return [
    `Make clean photographs for the ${section.id} section.`,
    "Use image_edit on the attached design. Use image_gen only when the design has no usable photo area.",
    "Each photo must show the real subject with no text, logo, button, caption, or page chrome.",
    "Save exactly these files and nothing else:",
    ...photos.map((rel) => `- ${rel}`),
    "Do not write Astro, CSS, or HTML. Do not search the web.",
  ].join("\n");
}

async function spawnLiveMedia(
  projectDir: string,
  section: ApprovedSectionInput,
  designImage: string,
  photos: readonly string[],
  prompt: string,
): Promise<boolean> {
  let command = "grok";
  try {
    command = resolveGrokCommand(process.env);
  } catch {
    return false;
  }
  const promptPath = writeMediaPrompt(projectDir, section.id, prompt, designImage);
  const args = [
    "--no-auto-update",
    "--no-alt-screen",
    "--prompt-file",
    promptPath,
    "-m",
    "grok-4.7-build-fast",
    "--cwd",
    projectDir,
    "--output-format",
    "streaming-json",
    "--effort",
    "low",
    "--max-turns",
    String(CHAT_MEDIA_TURN_CAP),
    "--tools",
    "image_gen,image_edit,read_file,write,list_dir",
    "--deny",
    "WebSearch(*)",
    "--deny",
    "WebFetch(*)",
    "--deny",
    "Bash(*)",
    "--sandbox",
    "workspace",
  ];
  const code = await runMediaProcess(command, args, projectDir);
  normalizePhotos(projectDir, photos);
  return code === 0 && photos.every((rel) => existsSync(path.join(projectDir, rel)));
}

function writeMediaPrompt(projectDir: string, sectionId: string, prompt: string, designImage: string): string {
  const dir = path.join(projectDir, ".hitchhiker", "tmp");
  mkdirSync(dir, { recursive: true });
  const textPath = path.join(dir, `media-${sectionId}.md`);
  writeFileSync(textPath, `${prompt}\n`, "utf8");
  if (designImage === "" || !existsSync(designImage)) return textPath;
  const attached = downscale(projectDir, designImage);
  const bytes = readFileSync(attached);
  const file = path.join(dir, `media-${sectionId}.json`);
  writeFileSync(
    file,
    JSON.stringify([
      { type: "text", text: prompt },
      { type: "image", mimeType: attached.endsWith(".jpg") || attached.endsWith(".jpeg") ? "image/jpeg" : "image/png", data: bytes.toString("base64") },
    ]),
    "utf8",
  );
  return file;
}

function downscale(projectDir: string, image: string): string {
  const dir = path.join(projectDir, ".hitchhiker", "tmp", "attach");
  mkdirSync(dir, { recursive: true });
  const dest = path.join(dir, `media-${path.basename(image)}.jpg`);
  const result = spawnSync(
    "ffmpeg",
    ["-hide_banner", "-loglevel", "error", "-y", "-i", image, "-vf", "scale='min(1024,iw)':-2", "-q:v", "4", dest],
    { encoding: "utf8" },
  );
  if (result.status === 0 && existsSync(dest)) return dest;
  return image;
}

function runMediaProcess(command: string, args: readonly string[], cwd: string): Promise<number> {
  return new Promise((resolve) => {
    const child = spawn(command, [...args], hiddenChildOptions({ cwd, stdio: "ignore" as const }));
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        // The process already exited.
      }
    }, 180_000);
    child.on("error", () => {
      clearTimeout(timer);
      resolve(1);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve(code ?? 1);
    });
  });
}

function normalizePhotos(projectDir: string, photos: readonly string[]): void {
  for (const rel of photos) {
    const dest = path.join(projectDir, rel);
    if (existsSync(dest) && statSync(dest).isFile() && statSync(dest).size > 0) continue;
    const stem = dest.replace(/\.webp$/i, "");
    for (const ext of [".png", ".jpg", ".jpeg", ".webp"]) {
      const source = `${stem}${ext}`;
      if (source === dest || !existsSync(source)) continue;
      convertToWebp(source, dest);
      if (existsSync(dest)) break;
    }
  }
}

function cropDesignPhoto(source: string, dest: string, index: number, count: number): void {
  mkdirSync(path.dirname(dest), { recursive: true });
  if (source === "" || !existsSync(source)) {
    writeFallbackPixel(dest);
    return;
  }
  const filter = count <= 1 ? "crop=iw:ih*0.58:0:0" : gridCrop(index, count);
  const cropped = spawnSync(
    "ffmpeg",
    ["-hide_banner", "-loglevel", "error", "-y", "-i", source, "-vf", filter, "-frames:v", "1", dest],
    { encoding: "utf8" },
  );
  if (cropped.status === 0 && existsSync(dest) && statSync(dest).size > 0) return;
  convertToWebp(source, dest);
  if (!existsSync(dest)) writeFallbackPixel(dest);
}

function gridCrop(index: number, count: number): string {
  const cols = count <= 2 ? count : 2;
  const rows = Math.ceil(count / cols);
  const col = index % cols;
  const row = Math.floor(index / cols);
  return `crop=iw/${cols}:ih*0.7/${rows}:${col}*iw/${cols}:ih*0.3+${row}*ih*0.7/${rows}`;
}

function convertToWebp(source: string, dest: string): void {
  spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", source, "-frames:v", "1", dest], { encoding: "utf8" });
}

function writeFallbackPixel(dest: string): void {
  spawnSync(
    "ffmpeg",
    ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "color=c=0xf6efe6:s=64x64", "-frames:v", "1", dest],
    { encoding: "utf8" },
  );
}
