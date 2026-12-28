/**
 * One project session per desk. It advances on every project switch,
 * including the guided sample and A -> B -> A. Mutating forms carry it.
 */

import { randomBytes, timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";

export const STALE_PROJECT_MESSAGE = "This page is for a different project. Reload.";
export const PROJECT_SESSION_HEADER = "x-hh-project";
export const PROJECT_SESSION_FIELD = "projectSession";

export function issueProjectSession(): string {
  return randomBytes(16).toString("hex");
}

export function sessionsMatch(expected: string, provided: string): boolean {
  const left = Buffer.from(expected);
  const right = Buffer.from(provided);
  if (left.length !== right.length || left.length === 0) return false;
  return timingSafeEqual(left, right);
}

export function readProjectSession(
  req: IncomingMessage,
  raw: string,
  contentType: string,
): string | null {
  const header = req.headers[PROJECT_SESSION_HEADER];
  if (typeof header === "string" && header.trim() !== "") return header.trim();
  const query = queryValue(req.url ?? "", PROJECT_SESSION_FIELD);
  if (query !== null && query !== "") return query;
  const mime = contentType.split(";")[0]?.trim().toLowerCase() ?? "";
  if (mime === "application/json") {
    try {
      const value: unknown = JSON.parse(raw);
      if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
      const session = (value as Record<string, unknown>)[PROJECT_SESSION_FIELD];
      return typeof session === "string" ? session : null;
    } catch {
      return null;
    }
  }
  if (mime.startsWith("multipart/")) return multipartField(raw, PROJECT_SESSION_FIELD);
  if (mime === "application/x-www-form-urlencoded" || raw.includes("=")) {
    return new URLSearchParams(raw).get(PROJECT_SESSION_FIELD);
  }
  return null;
}

export function stampProjectSession(html: string, session: string): string {
  if (session === "") return html;
  let page = html;
  if (!page.includes('name="hh-project-session"')) {
    if (page.includes('<meta charset="utf-8" />')) {
      page = page.replace(
        '<meta charset="utf-8" />',
        `<meta charset="utf-8" />\n    <meta name="hh-project-session" content="${session}" />`,
      );
    } else if (page.includes("<head>")) {
      page = page.replace("<head>", `<head>\n    <meta name="hh-project-session" content="${session}" />`);
    }
  }
  page = page.replace(/<form\b([^>]*)>/gi, (full, attrs: string) => {
    if (!/\bmethod\s*=\s*(["']?)post\1/i.test(attrs)) return full;
    if (/\bname\s*=\s*(["']?)projectSession\1/i.test(full)) return full;
    return `${full}<input type="hidden" name="projectSession" value="${session}" />`;
  });
  page = page.replace(/((?:action|href)=["'])([^"']*)(["'])/gi, (full, prefix: string, url: string, quote: string) => {
    if (!/[?&](?:amp;)?csrf=/.test(url)) return full;
    if (url.includes("projectSession=")) return full;
    const join = url.includes("?") ? (url.includes("&amp;") ? "&amp;" : "&") : "?";
    return `${prefix}${url}${join}projectSession=${session}${quote}`;
  });
  return page;
}

function multipartField(raw: string, name: string): string | null {
  const pattern = new RegExp(`name="${name}"\\r?\\n\\r?\\n([^\\r\\n]*)`);
  const match = pattern.exec(raw);
  const value = match?.[1]?.trim() ?? "";
  return value === "" ? null : value;
}

function queryValue(rawUrl: string, name: string): string | null {
  try {
    return new URL(rawUrl, "http://localhost").searchParams.get(name);
  } catch {
    return null;
  }
}
