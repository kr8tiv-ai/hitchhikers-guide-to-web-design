/**
 * Clean section photographs for the chat site build.
 * Choices and interview uploads are copied when the queue is prepared.
 * Live generation waits until the build job starts, then uses Grok Imagine
 * and copies the returned picture into public/sections.
 */

import { spawnSync } from "node:child_process";
import { appendFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { resolveGrokCommand, spawnGrok, type SpawnLike, type SpawnOutput, type SpawnRequest } from "../ai/grok-cli.ts";
import { packagedModule } from "../packaged-dir.ts";
import { hiddenChildOptions } from "../hidden-child.ts";
import { hasVideoChoice, mediaPlanFromAnswers } from "../spec/media-plan.ts";
import { sha256File } from "../tool-install/checksum.ts";
import { loadFacts } from "./suggest.ts";
import { compileApprovedBuildInputs, type ApprovedSectionInput } from "./approved-build-inputs.ts";
import { readSectionMedia, type SectionMediaChoice } from "./section-media.ts";

export const CHAT_SECTION_PHOTO_DIR = "public/sections";
export const CHAT_PHOTO_FAIL = "The section photos could not be made. Press Retry.";
const PHOTO_MANIFEST_REL = ".hitchhiker/chat-section-photos.json";
const PHOTO_LOG_REL = ".hitchhiker/chat-media.log";
const PHOTO_EXTS = [".png", ".jpg", ".jpeg", ".webp", ".gif"] as const;
const VIDEO_EXTS = [".mp4", ".webm", ".mov", ".m4v"];
const IMAGINE_MODEL = "grok-imagine-image-2.0";

export interface ChatMediaRequest {
  projectDir: string;
  sectionId: string;
  designImage: string;
  photos: string[];
  prompt: string;
}

export type ChatMediaRunner = (request: ChatMediaRequest) => Promise<boolean>;

export interface ChatImagineImage {
  b64?: string;
  url?: string;
}

export interface ChatImagineProvider {
  generateImage(req: { model: string; prompt: string; aspect: string; n: number }): Promise<ChatImagineImage[]>;
  editImage?(req: {
    model: string;
    prompt: string;
    sources: readonly string[];
    n: number;
    aspect?: string;
  }): Promise<{ images: ChatImagineImage[]; note?: string }>;
}

export interface ChatImagineDeps {
  spawn?: SpawnLike;
  env?: NodeJS.ProcessEnv;
  browserDriver?: unknown;
}

interface MediaModule {
  resolveDeskProvider(projectDir: string, deps: ChatImagineDeps): ChatImagineProvider;
}

interface PhotoRecord {
  source: "imagine" | "choice" | "upload";
  file: string;
}

type PhotoManifest = Record<string, PhotoRecord>;

let mediaRunner: ChatMediaRunner | null = null;
const imagineProviders = new Map<string, ChatImagineProvider>();
const imagineDeps = new Map<string, ChatImagineDeps>();

// An injected provider may return only a file in cli-out or browser-out.
// Built-in providers return the bytes for each request and can run in parallel.
function usesSharedOutputs(projectDir: string): boolean {
  return mediaRunner === null && imagineProviders.has(path.resolve(projectDir));
}

export function setChatMediaRunner(next: ChatMediaRunner | null): void {
  mediaRunner = next;
}

export function setChatImagineProvider(projectDir: string, provider: ChatImagineProvider | null): void {
  const key = path.resolve(projectDir);
  if (provider === null) imagineProviders.delete(key);
  else imagineProviders.set(key, provider);
}

export function setChatImagineDeps(projectDir: string, deps: ChatImagineDeps | null): void {
  const key = path.resolve(projectDir);
  if (deps === null) imagineDeps.delete(key);
  else imagineDeps.set(key, deps);
}

export function chatMediaGenerationReady(projectDir: string): boolean {
  if (mediaRunner !== null) return true;
  if (imagineProviders.has(path.resolve(projectDir))) return true;
  if (process.env.NODE_TEST_CONTEXT !== undefined && process.env.NODE_TEST_CONTEXT !== "") return false;
  return true;
}

export function chatSectionPhotoCount(section: ApprovedSectionInput): number {
  const text = `${section.id} ${section.title} ${section.description}`.toLowerCase();
  if (section.id === "menu" || /\b(grid|gallery|pictures|photos)\b/.test(text)) return 4;
  return 1;
}

export function chatSectionPhotoRels(section: ApprovedSectionInput, projectDir = ""): string[] {
  const count = chatSectionPhotoCount(section);
  return Array.from({ length: count }, (_, index) => photoRel(projectDir, section.id, index + 1));
}

export function chatSectionPhotosReady(projectDir: string, section: ApprovedSectionInput): boolean {
  return chatSectionPhotoRels(section, projectDir).every((rel) => recordedPhoto(projectDir, rel));
}

function photosOnly(projectDir: string): boolean {
  const { answers } = loadFacts(projectDir);
  return hasVideoChoice(answers) && mediaPlanFromAnswers(answers).source === "photos";
}

export function chatSectionVideoRel(projectDir: string, sectionId: string): string {
  const choice = readSectionMedia(projectDir)[sectionId];
  if (choice !== undefined) {
    if (choice.kind !== "video") return "";
    const ext = path.extname(choice.file).toLowerCase() || ".mp4";
    const rel = `${CHAT_SECTION_PHOTO_DIR}/${sectionId}-bg${ext}`;
    return !photosOnly(projectDir) && existsSync(path.join(projectDir, rel)) ? rel : "";
  }
  for (const ext of VIDEO_EXTS) {
    const rel = `${CHAT_SECTION_PHOTO_DIR}/${sectionId}-bg${ext}`;
    if (existsSync(path.join(projectDir, rel))) return photosOnly(projectDir) ? "" : rel;
  }
  return "";
}

// Older builds left no manifest for copied videos. Remove a background only
// when the original is still available and the copy was never edited.
async function clearCopiedVideos(projectDir: string, media: SectionMediaChoice[]): Promise<void> {
  const originals = new Set(media.filter((item) => item.kind === "video").map((item) => path.resolve(projectDir, item.file)));
  if (originals.size === 0) return;
  const dir = path.resolve(projectDir, CHAT_SECTION_PHOTO_DIR);
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isFile() || !videoExt(entry.name) || !path.parse(entry.name).name.endsWith("-bg")) continue;
    const copy = path.join(dir, entry.name);
    if ([...originals].some((source) => path.relative(source, copy) === "")) continue;
    const size = statSync(copy).size;
    for (const original of originals) {
      if (!existsSync(original) || !statSync(original).isFile() || statSync(original).size !== size) continue;
      if (await sha256File(copy) !== await sha256File(original)) continue;
      unlinkSync(copy);
      break;
    }
  }
}

/** Copy chosen media. Generate only when the live build asks for it. */
export async function prepareChatSectionMedia(
  projectDir: string,
  options: { generate?: boolean } = {},
): Promise<void> {
  const inputs = compileApprovedBuildInputs(projectDir);
  mkdirSync(path.join(projectDir, "public", "sections"), { recursive: true });
  const choices = readSectionMedia(projectDir);
  const allUploads = interviewMediaUploads(projectDir);
  const stillsOnly = photosOnly(projectDir);
  if (stillsOnly) await clearCopiedVideos(projectDir, [...allUploads, ...Object.values(choices)]);
  const uploads = stillsOnly ? allUploads.filter((row) => row.kind === "image") : allUploads;
  const used = new Set<string>();
  const pending: Array<{ section: ApprovedSectionInput; photos: string[] }> = [];
  for (const section of inputs.sections) {
    const choice = choices[section.id];
    if (choice !== undefined && !(stillsOnly && choice.kind === "video") && placeChosenMedia(projectDir, section, choice, "choice")) {
      const missing = missingPhotos(projectDir, section);
      if (missing.length > 0) pending.push({ section, photos: missing });
      continue;
    }
    const upload = uploads.find((row) => !used.has(row.file));
    if (upload !== undefined && placeChosenMedia(projectDir, section, upload, "upload")) {
      used.add(upload.file);
      const missing = missingPhotos(projectDir, section);
      if (missing.length > 0) pending.push({ section, photos: missing });
      continue;
    }
    pending.push({ section, photos: missingPhotos(projectDir, section) });
  }
  if (options.generate !== true) return;
  const jobs = pending.flatMap((row) =>
    row.photos.map((rel) => ({
      section: row.section,
      rel,
      index: photoIndex(rel),
      count: chatSectionPhotoCount(row.section),
    })),
  );
  if (jobs.length === 0) return;
  const generate = (job: (typeof jobs)[number]) =>
    generatePhotoTwice(projectDir, job.section, job.rel, job.index, job.count);
  if (usesSharedOutputs(projectDir)) {
    // Take each directory snapshot only after the previous writer has finished.
    for (const job of jobs) {
      if (!(await generate(job))) throw new Error(CHAT_PHOTO_FAIL);
    }
    return;
  }
  // Retry reads the photo manifest. Let every in-flight writer finish first.
  const results = await Promise.allSettled(jobs.map(generate));
  const blocked = results.find((result) => result.status === "rejected");
  if (blocked) throw blocked.reason;
  if (results.some((result) => result.status === "fulfilled" && !result.value)) throw new Error(CHAT_PHOTO_FAIL);
}

function missingPhotos(projectDir: string, section: ApprovedSectionInput): string[] {
  const missing: string[] = [];
  for (let index = 1; index <= chatSectionPhotoCount(section); index += 1) {
    const rel = photoRel(projectDir, section.id, index);
    if (recordedPhoto(projectDir, rel)) continue;
    clearUnrecordedPhoto(projectDir, section.id, index);
    missing.push(`${CHAT_SECTION_PHOTO_DIR}/${section.id}-${index}.png`);
  }
  return missing;
}

function photoRel(projectDir: string, sectionId: string, index: number): string {
  const stem = `${CHAT_SECTION_PHOTO_DIR}/${sectionId}-${index}`;
  if (projectDir !== "") {
    for (const ext of PHOTO_EXTS) {
      const rel = `${stem}${ext}`;
      if (existsSync(path.join(projectDir, rel)) && recordedPhoto(projectDir, rel)) return rel;
    }
    for (const ext of PHOTO_EXTS) {
      const rel = `${stem}${ext}`;
      if (existsSync(path.join(projectDir, rel))) return rel;
    }
  }
  return `${stem}.png`;
}

function photoIndex(rel: string): number {
  const match = /-(\d+)\.[a-z0-9]+$/i.exec(rel);
  return match?.[1] === undefined ? 1 : Number.parseInt(match[1], 10);
}

function recordedPhoto(projectDir: string, rel: string): boolean {
  const abs = path.join(projectDir, rel);
  if (!existsSync(abs) || !statSync(abs).isFile() || statSync(abs).size === 0) return false;
  const record = readManifest(projectDir)[rel];
  return record !== undefined && record.file === rel;
}

function clearUnrecordedPhoto(projectDir: string, sectionId: string, index: number): void {
  const manifest = readManifest(projectDir);
  for (const ext of PHOTO_EXTS) {
    const rel = `${CHAT_SECTION_PHOTO_DIR}/${sectionId}-${index}${ext}`;
    if (manifest[rel] !== undefined) continue;
    const abs = path.join(projectDir, rel);
    if (!existsSync(abs)) continue;
    try {
      unlinkSync(abs);
    } catch {
      // A later generate will fail if the crop cannot be replaced.
    }
  }
}

function placeChosenMedia(
  projectDir: string,
  section: ApprovedSectionInput,
  choice: SectionMediaChoice,
  source: "choice" | "upload",
): boolean {
  const origin = path.join(projectDir, choice.file);
  if (!existsSync(origin) || !statSync(origin).isFile()) return false;
  mkdirSync(path.join(projectDir, "public", "sections"), { recursive: true });
  if (choice.kind === "video") {
    const ext = path.extname(origin).toLowerCase() || ".mp4";
    const dest = path.join(projectDir, "public", "sections", `${section.id}-bg${ext}`);
    cpSync(origin, dest);
    writePosterStill(projectDir, section, origin, source);
    return existsSync(dest);
  }
  const ext = imageExt(origin) ? path.extname(origin).toLowerCase() : ".png";
  const rel = `${CHAT_SECTION_PHOTO_DIR}/${section.id}-1${ext === ".jpeg" ? ".jpg" : ext}`;
  const dest = path.join(projectDir, rel);
  cpSync(origin, dest);
  recordPhoto(projectDir, rel, source);
  return existsSync(dest);
}

function writePosterStill(projectDir: string, section: ApprovedSectionInput, source: string, origin: "choice" | "upload"): void {
  const existing = photoRel(projectDir, section.id, 1);
  if (recordedPhoto(projectDir, existing)) return;
  const destRel = `${CHAT_SECTION_PHOTO_DIR}/${section.id}-1.png`;
  const dest = path.join(projectDir, destRel);
  const extracted = extractPoster(source, dest);
  if (extracted) recordPhoto(projectDir, destRel, origin);
}

function extractPoster(source: string, dest: string): boolean {
  const result = spawnSync(
    "ffmpeg",
    ["-hide_banner", "-loglevel", "error", "-y", "-i", source, "-frames:v", "1", dest],
    hiddenChildOptions({ encoding: "utf8" as const, timeout: 30_000 }),
  );
  return result.status === 0 && existsSync(dest) && statSync(dest).size > 0;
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
  return VIDEO_EXTS.includes(path.extname(file).toLowerCase());
}

function imageExt(file: string): boolean {
  return PHOTO_EXTS.includes(path.extname(file).toLowerCase() as (typeof PHOTO_EXTS)[number]);
}

async function generatePhotoTwice(
  projectDir: string,
  section: ApprovedSectionInput,
  rel: string,
  index: number,
  count: number,
): Promise<boolean> {
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const ok = await generatePhoto(projectDir, section, rel, index, count, attempt);
      if (ok) return true;
      logMedia(projectDir, `fail ${section.id} ${rel} attempt ${attempt}: no picture`);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "generation failed";
      logMedia(projectDir, `fail ${section.id} ${rel} attempt ${attempt}: ${message}`);
      // The media package requests user intervention for sign-in, quota or CAPTCHA.
      if (error instanceof Error && error.name === "ImagineHandsBack") throw error;
    }
  }
  return false;
}

async function generatePhoto(
  projectDir: string,
  section: ApprovedSectionInput,
  rel: string,
  index: number,
  count: number,
  attempt: number,
): Promise<boolean> {
  const prompt = mediaPrompt(projectDir, section, index, count);
  const designImage = section.image === "" ? "" : path.join(projectDir, section.image);
  logMedia(projectDir, `call ${section.id} ${rel} attempt ${attempt}`);
  if (mediaRunner !== null) {
    const produced = await mediaRunner({
      projectDir,
      sectionId: section.id,
      designImage,
      photos: [rel],
      prompt,
    });
    if (produced && adoptRunnerPhoto(projectDir, rel)) return true;
    return false;
  }
  const provider = await imagineProvider(projectDir);
  const before = usesSharedOutputs(projectDir) ? new Set(listImagineOutputs(projectDir)) : null;
  let images: ChatImagineImage[] = [];
  try {
    if (designImage !== "" && existsSync(designImage) && provider.editImage !== undefined) {
      const edited = await provider.editImage({
        model: IMAGINE_MODEL,
        prompt,
        sources: [designImage],
        n: 1,
        aspect: "16:9",
      });
      images = edited.images;
    } else {
      images = await provider.generateImage({
        model: IMAGINE_MODEL,
        prompt,
        aspect: "16:9",
        n: 1,
      });
    }
  } catch (error: unknown) {
    const collected = collectImagineBytes(projectDir, before, []);
    if (collected === null) throw error;
    return writeGeneratedPhoto(projectDir, rel, collected);
  }
  const bytes = collectImagineBytes(projectDir, before, images);
  if (bytes === null) return false;
  return writeGeneratedPhoto(projectDir, rel, bytes);
}

function adoptRunnerPhoto(projectDir: string, rel: string): boolean {
  const abs = path.join(projectDir, rel);
  if (existsSync(abs) && statSync(abs).size > 0) {
    recordPhoto(projectDir, rel, "imagine");
    return true;
  }
  const stem = abs.replace(/\.[a-z0-9]+$/i, "");
  for (const ext of PHOTO_EXTS) {
    const source = `${stem}${ext}`;
    if (!existsSync(source) || statSync(source).size === 0) continue;
    const bytes = readFileSync(source);
    return writeGeneratedPhoto(projectDir, rel, bytes);
  }
  return false;
}

function mediaPrompt(projectDir: string, section: ApprovedSectionInput, index: number, count: number): string {
  const facts = safeAnswers(projectDir);
  const name = facts.find((row) => row.id === "Q-01")?.value.trim() || "the business";
  const business = facts.find((row) => row.id === "Q-02")?.value.replace(/\s+/g, " ").trim() || name;
  const subject = facts.find((row) => row.id === "Q-22a")?.value.replace(/\s+/g, " ").trim() || section.description;
  const lines = [
    `Business: ${name}. ${business}`,
    `Subject: ${subject}`,
    `Section: ${section.title || section.id}. ${section.description}`,
    "Make a clean photograph of the subject in the same light and palette as the design.",
    "No text, logo, caption, button, watermark, or page chrome.",
  ];
  if (count > 1) {
    lines.push(
      `This is photograph ${index} of ${count} for the ${section.title || section.id} section.`,
      "Make it distinct from the other photographs in this set: a different angle, arrangement, and moment.",
    );
  }
  return lines.join("\n");
}

function safeAnswers(projectDir: string): Array<{ id: string; value: string }> {
  try {
    return loadFacts(projectDir).answers.map((answer) => ({ id: answer.id, value: answer.value }));
  } catch {
    return [];
  }
}

async function imagineProvider(projectDir: string): Promise<ChatImagineProvider> {
  const installed = imagineProviders.get(path.resolve(projectDir));
  if (installed !== undefined) return installed;
  const href = pathToFileURL(packagedModule("assets", "src/section-generate.ts")).href;
  const media = (await import(href)) as MediaModule;
  const deps = imagineDeps.get(path.resolve(projectDir)) ?? defaultImagineDeps();
  return media.resolveDeskProvider(projectDir, deps);
}

function defaultImagineDeps(): ChatImagineDeps {
  return { spawn: imagineCliSpawn, env: process.env };
}

function imagineCliSpawn(request: SpawnRequest): Promise<SpawnOutput> {
  let command = request.command;
  try {
    command = resolveGrokCommand(request.env);
  } catch {
    command = request.command;
  }
  return spawnGrok({ ...request, command });
}

function collectImagineBytes(projectDir: string, before: ReadonlySet<string> | null, images: readonly ChatImagineImage[]): Buffer | null {
  const encoded = images[0]?.b64 ?? "";
  if (encoded !== "") {
    const bytes = Buffer.from(encoded, "base64");
    if (bytes.length > 0) return bytes;
  }
  if (before === null) return null;
  const fresh = listImagineOutputs(projectDir).filter((file) => !before.has(file));
  fresh.sort((left, right) => statSync(right).mtimeMs - statSync(left).mtimeMs);
  for (const file of fresh) {
    if (!existsSync(file) || statSync(file).size === 0) continue;
    return readFileSync(file);
  }
  return null;
}

function listImagineOutputs(projectDir: string): string[] {
  const dirs = [
    path.join(projectDir, ".hitchhiker", "assets", "cli-out"),
    path.join(projectDir, ".hitchhiker", "assets", "browser-out"),
  ];
  const found: string[] = [];
  for (const dir of dirs) {
    if (!existsSync(dir)) continue;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const abs = path.join(dir, entry.name);
      if (imageExt(abs)) found.push(abs);
    }
  }
  return found;
}

function writeGeneratedPhoto(projectDir: string, plannedRel: string, bytes: Buffer): boolean {
  const ext = pictureExt(bytes);
  if (ext === "") return false;
  const stem = plannedRel.replace(/\.[a-z0-9]+$/i, "");
  const rel = `${stem}${ext}`;
  const dest = path.join(projectDir, rel);
  mkdirSync(path.dirname(dest), { recursive: true });
  writeFileSync(dest, bytes);
  if (rel !== plannedRel) {
    const planned = path.join(projectDir, plannedRel);
    if (existsSync(planned) && planned !== dest) {
      try {
        unlinkSync(planned);
      } catch {
        // The recorded file is the one the layout step will read.
      }
    }
  }
  recordPhoto(projectDir, rel, "imagine");
  return existsSync(dest) && statSync(dest).size > 0;
}

function pictureExt(bytes: Buffer): string {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return ".png";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return ".jpg";
  if (bytes.length >= 12 && bytes.subarray(0, 4).toString("ascii") === "RIFF" && bytes.subarray(8, 12).toString("ascii") === "WEBP") {
    return ".webp";
  }
  if (bytes.length >= 6 && bytes.subarray(0, 3).toString("ascii") === "GIF") return ".gif";
  return "";
}

function readManifest(projectDir: string): PhotoManifest {
  const file = path.join(projectDir, PHOTO_MANIFEST_REL);
  if (!existsSync(file)) return {};
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    const out: PhotoManifest = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value !== "object" || value === null) continue;
      const record = value as { source?: unknown; file?: unknown };
      if (record.source !== "imagine" && record.source !== "choice" && record.source !== "upload") continue;
      if (typeof record.file !== "string" || record.file === "") continue;
      out[key] = { source: record.source, file: record.file };
    }
    return out;
  } catch {
    return {};
  }
}

function recordPhoto(projectDir: string, rel: string, source: PhotoRecord["source"]): void {
  const manifest = readManifest(projectDir);
  const stem = rel.replace(/\.[a-z0-9]+$/i, "");
  for (const key of Object.keys(manifest)) {
    if (key.replace(/\.[a-z0-9]+$/i, "") === stem && key !== rel) delete manifest[key];
  }
  manifest[rel] = { source, file: rel };
  const file = path.join(projectDir, PHOTO_MANIFEST_REL);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
}

function logMedia(projectDir: string, line: string): void {
  const file = path.join(projectDir, PHOTO_LOG_REL);
  mkdirSync(path.dirname(file), { recursive: true });
  appendFileSync(file, `${new Date().toISOString()} ${line}\n`, "utf8");
}
