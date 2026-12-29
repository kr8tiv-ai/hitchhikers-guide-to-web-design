/**
 * Backend connection for accounts sites.
 * Stores the project URL and the public anon key only.
 * Never stores a password or a service-role secret.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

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
  return SERVICE_ROLE.test(value);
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
  return connection;
}

export function backendConnected(projectDir: string): boolean {
  return readBackendConnection(projectDir) !== null;
}
