/**
 * Backend connection for accounts sites.
 * Stores the project URL and the public anon key only.
 * Never stores a password or a service-role secret.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { resolveSiteOutputDir } from "../spec/site-output.ts";

export const BACKEND_FILE = path.join(".hitchhiker", "backend.json");

export interface BackendConnection {
  url: string;
  anonKey: string;
}

export class BackendConnectError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BackendConnectError";
  }
}

const SERVICE_ROLE = /service[_-]?role|sb_secret_/i;

export function looksLikeServiceRole(value: string): boolean {
  if (SERVICE_ROLE.test(value)) return true;
  return jwtRole(value) === "service_role";
}

function jwtRole(value: string): string {
  const parts = value.trim().split(".");
  if (parts.length < 2 || parts[1] === undefined || parts[1] === "") return "";
  try {
    const parsed: unknown = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return "";
    const role = (parsed as { role?: unknown }).role;
    return typeof role === "string" ? role.trim().toLowerCase() : "";
  } catch {
    return "";
  }
}

export function parseBackendConnection(url: string, anonKey: string): BackendConnection {
  const cleanUrl = url.trim();
  const cleanKey = anonKey.trim();
  if (cleanUrl === "" || cleanKey === "") {
    throw new BackendConnectError("Enter the project URL and the public anon key.");
  }
  if (looksLikeServiceRole(cleanUrl) || looksLikeServiceRole(cleanKey)) {
    throw new BackendConnectError("Use the public anon key. Do not paste a service-role secret.");
  }
  let parsed: URL;
  try {
    parsed = new URL(cleanUrl);
  } catch {
    throw new BackendConnectError("The project URL is not a valid address.");
  }
  if (parsed.protocol !== "https:" && parsed.hostname !== "127.0.0.1" && parsed.hostname !== "localhost") {
    throw new BackendConnectError("The project URL must use HTTPS.");
  }
  return { url: parsed.toString().replace(/\/$/, ""), anonKey: cleanKey };
}

export function backendPath(projectDir: string): string {
  return path.join(projectDir, BACKEND_FILE);
}

export function readBackendConnection(projectDir: string): BackendConnection | null {
  const file = backendPath(projectDir);
  if (!existsSync(file)) return null;
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
    const record = parsed as Record<string, unknown>;
    if (typeof record.url !== "string" || typeof record.anonKey !== "string") return null;
    if (looksLikeServiceRole(record.anonKey) || looksLikeServiceRole(record.url)) return null;
    return { url: record.url, anonKey: record.anonKey };
  } catch {
    return null;
  }
}

export function writeBackendConnection(projectDir: string, url: string, anonKey: string): BackendConnection {
  const connection = parseBackendConnection(url, anonKey);
  mkdirSync(path.join(projectDir, ".hitchhiker"), { recursive: true });
  writeFileSync(backendPath(projectDir), `${JSON.stringify(connection, null, 2)}\n`, "utf8");
  refreshBakedConnection(projectDir, connection);
  return connection;
}

function refreshBakedConnection(projectDir: string, connection: BackendConnection): void {
  const output = resolveSiteOutputDir(projectDir);
  const files = [
    path.join(projectDir, "public", "listings.html"),
    path.join(projectDir, "dist", "listings.html"),
    path.join(output.abs, "listings.html"),
    path.join(projectDir, ".hitchhiker", "accounts", "site.html"),
  ];
  const baked = JSON.stringify({ url: connection.url, anonKey: connection.anonKey, live: true });
  for (const file of files) {
    if (!existsSync(file)) continue;
    const html = readFileSync(file, "utf8");
    const next = html
      .replace(/<script type="application\/json" data-backend>[\s\S]*?<\/script>/, `<script type="application/json" data-backend>${baked}</script>`)
      .replace(
        /<p data-accounts-status>[\s\S]*?<\/p>/,
        "<p data-accounts-status>The connected service is saved. Sign-in stays unavailable until the page runtime is ready.</p>",
      );
    writeFileSync(file, next, "utf8");
  }
}

export function backendConnected(projectDir: string): boolean {
  return readBackendConnection(projectDir) !== null;
}
