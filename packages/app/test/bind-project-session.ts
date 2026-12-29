/**
 * Existing desk tests post with CSRF only. Attach the current project session
 * unless the test already sent one, so Spec 025 can reject a stale tab.
 * Writes are flushed as soon as the session is known. A request that never
 * calls end, such as a declared 26 MB upload, still reaches the desk.
 */
import http from "node:http";
import type { RequestOptions } from "node:http";

const originalRequest = http.request.bind(http);
const originalFetch = globalThis.fetch.bind(globalThis);

function headerValue(headers: RequestOptions["headers"] | HeadersInit | undefined, name: string): string {
  if (headers === undefined) return "";
  if (headers instanceof Headers) return headers.get(name) ?? "";
  if (Array.isArray(headers)) {
    const found = headers.find((pair) => pair[0]?.toLowerCase() === name);
    return found?.[1] ?? "";
  }
  const record = headers as Record<string, unknown>;
  const direct = record[name] ?? record[name.toLowerCase()];
  return typeof direct === "string" ? direct : "";
}

function isLocalHost(host: string): boolean {
  return host === "127.0.0.1" || host.startsWith("127.0.0.1:") || host === "localhost" || host.startsWith("localhost:");
}

function portOf(options: RequestOptions): number {
  if (typeof options.port === "number") return options.port;
  if (typeof options.port === "string" && options.port !== "") return Number(options.port);
  const host = String(options.host ?? "");
  const matched = /:(\d+)$/.exec(host);
  return matched === null ? 80 : Number(matched[1]);
}

function readSessionOnce(port: number): Promise<string> {
  return new Promise((resolve) => {
    const req = originalRequest(
      { hostname: "127.0.0.1", port, path: "/", method: "GET", agent: false, headers: { connection: "close" } },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          const html = Buffer.concat(chunks).toString("utf8");
          const matched =
            /name="hh-project-session" content="([^"]+)"/.exec(html) ?? /name="projectSession" value="([^"]+)"/.exec(html);
          resolve(matched?.[1] ?? "");
        });
        res.on("error", () => resolve(""));
      },
    );
    req.on("error", () => resolve(""));
    req.end();
  });
}

async function readSession(port: number): Promise<string> {
  const first = await readSessionOnce(port);
  if (first !== "") return first;
  return readSessionOnce(port);
}

function asBuffer(chunk: unknown): Buffer | null {
  if (chunk === undefined || chunk === null || typeof chunk === "function") return null;
  if (Buffer.isBuffer(chunk)) return chunk;
  if (chunk instanceof Uint8Array) return Buffer.from(chunk);
  return Buffer.from(String(chunk));
}

function alreadyBound(options: RequestOptions, body: Buffer): boolean {
  if (headerValue(options.headers, "x-hh-project") !== "") return true;
  if (String(options.path ?? "").includes("projectSession=")) return true;
  if (body.length === 0 || body.length > 1_000_000) return false;
  const text = body.toString("utf8");
  return /(?:^|&)projectSession=/.test(text) || text.includes('"projectSession"');
}

http.request = ((...args: unknown[]) => {
  const options = requestOptions(args);
  const host = String(options?.hostname ?? options?.host ?? "");
  const localPost =
    options !== null && String(options.method ?? "GET").toUpperCase() === "POST" && isLocalHost(host);
  if (localPost) stampFreshSocket(args);
  const req = originalRequest(...(args as Parameters<typeof http.request>));
  if (!localPost || options === null) {
    return req;
  }
  const originalWrite = req.write.bind(req);
  const originalEnd = req.end.bind(req);
  const pending: Buffer[] = [];
  let opened = false;
  let ended = false;
  let endCallback: (() => void) | undefined;
  const sessionReady = readSession(portOf(options));

  const flush = (session: string): void => {
    if (opened) return;
    opened = true;
    const body = Buffer.concat(pending);
    if (!alreadyBound(options, body) && session !== "") req.setHeader("x-hh-project", session);
    for (const chunk of pending) originalWrite(chunk);
    pending.length = 0;
    if (ended) originalEnd(endCallback);
  };

  req.write = ((chunk: unknown, encoding?: unknown, cb?: unknown) => {
    const buf = asBuffer(chunk);
    if (buf !== null) {
      if (opened) originalWrite(buf);
      else pending.push(buf);
    }
    if (typeof encoding === "function") (encoding as () => void)();
    else if (typeof cb === "function") (cb as () => void)();
    if (!opened) void sessionReady.then(flush);
    return true;
  }) as typeof req.write;

  req.end = ((chunk?: unknown, encoding?: unknown, cb?: unknown) => {
    const buf = asBuffer(chunk);
    if (buf !== null) {
      if (opened) originalWrite(buf);
      else pending.push(buf);
    }
    ended = true;
    const done = typeof chunk === "function" ? chunk : typeof encoding === "function" ? encoding : cb;
    endCallback = typeof done === "function" ? (done as () => void) : undefined;
    if (opened) originalEnd(endCallback);
    else void sessionReady.then(flush);
    return req;
  }) as typeof req.end;

  return req;
}) as typeof http.request;

globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
  const url = typeof input === "string" ? new URL(input, "http://127.0.0.1") : input instanceof URL ? input : new URL(input.url);
  const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
  if (method !== "POST" || !isLocalHost(url.hostname)) return originalFetch(input, init);
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
  const body = typeof init?.body === "string" ? init.body : "";
  if (headers.get("x-hh-project") || url.searchParams.has("projectSession") || /(?:^|&)projectSession=/.test(body) || body.includes('"projectSession"')) {
    return originalFetch(input, init);
  }
  const session = await readSession(Number(url.port || "80"));
  if (session !== "") headers.set("x-hh-project", session);
  return originalFetch(input, { ...init, headers });
}) as typeof fetch;

/** Keep-alive reuse after the desk idle timeout resets the socket on Windows. */
function stampFreshSocket(args: unknown[]): void {
  const first = args[0];
  if (typeof first === "string" || first instanceof URL) {
    if (typeof args[1] === "function") {
      args[2] = args[1];
      args[1] = { agent: false };
      return;
    }
    const extra = typeof args[1] === "object" && args[1] !== null ? (args[1] as RequestOptions) : {};
    if (extra.agent === undefined) extra.agent = false;
    args[1] = extra;
    return;
  }
  if (typeof first === "object" && first !== null && (first as RequestOptions).agent === undefined) {
    (first as RequestOptions).agent = false;
  }
}

function requestOptions(args: unknown[]): RequestOptions | null {
  const first = args[0];
  if (typeof first === "string" || first instanceof URL) {
    const url = new URL(String(first), "http://127.0.0.1");
    const extra = typeof args[1] === "object" && args[1] !== null ? (args[1] as RequestOptions) : {};
    return {
      hostname: url.hostname,
      port: url.port,
      path: `${url.pathname}${url.search}`,
      method: extra.method ?? "GET",
      headers: extra.headers,
    };
  }
  if (typeof first === "object" && first !== null) return first as RequestOptions;
  return null;
}
