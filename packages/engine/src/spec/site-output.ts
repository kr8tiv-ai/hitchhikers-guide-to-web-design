/**
 * Shared resolver for a project's built static output.
 * Next.js static export writes `out/`. Astro and Vite write `dist/`.
 * A configured output directory wins when it stays inside the project.
 */

import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import path from "node:path";

export interface SiteOutputDir {
  rel: string;
  abs: string;
  entryRel: string;
  entryAbs: string;
}

const CONFIG_RELS = [".hitchhiker/config.json", "hh.config.json"] as const;

export function readStackPick(projectDir: string): string {
  const file = path.join(projectDir, ".hitchhiker", "research", "STACK-DECISION.md");
  try {
    const text = readFileSync(file, "utf8");
    const matched = /^## Pick\s*\n+\s*([a-z0-9-]+)/m.exec(text);
    if (matched?.[1] !== undefined) return matched[1];
  } catch {
    // Fall through to package.json.
  }
  try {
    const raw = JSON.parse(readFileSync(path.join(projectDir, "package.json"), "utf8")) as {
      dependencies?: Record<string, unknown>;
      devDependencies?: Record<string, unknown>;
    };
    if (raw.dependencies?.next !== undefined || raw.devDependencies?.next !== undefined) return "next";
  } catch {
    // Default below.
  }
  return "astro";
}

/** Paths reserved for local configuration must never become public assets. */
export function isPrivateSitePath(relative: string): boolean {
  return relative.split(/[\\/]/).some((part) =>
    /^(?:\.env(?:\..*)?|\.git|\.hitchhiker|\.grok|\.npmrc|\.netrc|\.ssh|\.git-credentials|hh\.config\.json)$/i.test(part)
  );
}

function configuredOutput(projectDir: string): string | null {
  for (const rel of CONFIG_RELS) {
    try {
      const raw = JSON.parse(readFileSync(path.join(projectDir, rel), "utf8")) as {
        outputDir?: unknown;
        build?: { outputDir?: unknown };
      };
      const value = typeof raw.outputDir === "string" ? raw.outputDir : raw.build?.outputDir;
      if (typeof value !== "string" || value.trim() === "") continue;
      const cleaned = value.replace(/\\/g, "/").replace(/^\/+/, "").replace(/\/+$/, "");
      if (cleaned === "" || cleaned === "." || isPrivateSitePath(cleaned) || cleaned.includes("..") || path.isAbsolute(cleaned)) continue;
      return cleaned;
    } catch {
      // Try the next config file.
    }
  }
  return null;
}

function entryExists(projectDir: string, rel: string): boolean {
  try {
    return statSync(path.join(projectDir, rel, "index.html")).isFile();
  } catch {
    return false;
  }
}

/**
 * Resolve the folder `/site-preview/` and visual compare should serve.
 * When a stale `dist/` sits beside a newer `out/`, the current stack's
 * output wins.
 */
export function resolveSiteOutputDir(projectDir: string): SiteOutputDir {
  const configured = configuredOutput(projectDir);
  const pick = readStackPick(projectDir);
  const preferred = configured ?? (pick === "next" ? "out" : "dist");
  const candidates = [preferred, pick === "next" ? "out" : "dist", "out", "dist", "build"];
  let chosen = preferred;
  for (const rel of candidates) {
    if (entryExists(projectDir, rel)) {
      chosen = rel;
      break;
    }
  }
  if (!entryExists(projectDir, chosen) && pick === "next" && existsSync(path.join(projectDir, "out"))) {
    chosen = "out";
  }
  const abs = path.join(projectDir, chosen);
  return {
    rel: chosen,
    abs,
    entryRel: `${chosen}/index.html`,
    entryAbs: path.join(abs, "index.html"),
  };
}

export function siteOutputReady(projectDir: string): boolean {
  const resolved = resolveSiteOutputDir(projectDir);
  try {
    return statSync(resolved.entryAbs).isFile();
  } catch {
    return false;
  }
}

export function sitePreviewMime(file: string): string {
  const ext = path.extname(file).toLowerCase();
  if (ext === ".html" || ext === ".htm") return "text/html; charset=utf-8";
  if (ext === ".css") return "text/css; charset=utf-8";
  if (ext === ".js") return "text/javascript; charset=utf-8";
  if (ext === ".mjs") return "text/javascript; charset=utf-8";
  if (ext === ".json") return "application/json; charset=utf-8";
  if (ext === ".svg") return "image/svg+xml";
  if (ext === ".png") return "image/png";
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  if (ext === ".webp") return "image/webp";
  if (ext === ".gif") return "image/gif";
  if (ext === ".mp4") return "video/mp4";
  if (ext === ".webm") return "video/webm";
  if (ext === ".woff2") return "font/woff2";
  if (ext === ".ico") return "image/x-icon";
  return "application/octet-stream";
}

/** Confine a preview URL path to the resolved output directory. */
export function sitePreviewFile(projectDir: string, rel: string): { type: string; body: Buffer; abs: string } | null {
  const resolved = resolveSiteOutputDir(projectDir);
  let decoded = rel;
  try {
    decoded = decodeURIComponent(rel);
  } catch {
    return null;
  }
  const safe = decoded.replace(/^\/+/, "") || "index.html";
  if (safe.includes("\0") || safe.includes("\\") || safe.split("/").some((part) => part === "..")) return null;
  const abs = path.resolve(resolved.abs, safe);
  const root = path.resolve(resolved.abs);
  const relative = path.relative(root, abs);
  if (relative.startsWith("..") || path.isAbsolute(relative) || isPrivateSitePath(relative)) return null;
  try {
    const realRoot = realpathSync(root);
    const realFile = realpathSync(abs);
    const output = path.relative(realpathSync(projectDir), realRoot);
    const file = path.relative(realRoot, realFile);
    if ([output, file].some((part) => !part || part.startsWith("..") || path.isAbsolute(part) || isPrivateSitePath(part))) return null;
    if (!statSync(realFile).isFile()) return null;
    return { type: sitePreviewMime(abs), body: readFileSync(realFile), abs };
  } catch {
    return null;
  }
}
