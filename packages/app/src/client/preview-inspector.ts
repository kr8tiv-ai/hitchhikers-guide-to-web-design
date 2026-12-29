/**
 * Preview-only inspector. Runs inside the desk iframe. Never ships with the site.
 */
const MARK = "data-hh-preview-inspector";

interface InspectBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface InspectTarget {
  route: string;
  selector: string;
  tagName: string;
  textSnippet: string;
  outerHtmlSnippet: string;
  sectionId: string;
  boundingBox: InspectBox;
}

let enabled = false;
let hover: HTMLElement | null = null;
let badge: HTMLDivElement | null = null;

function inDeskPreview(): boolean {
  try {
    return window.parent !== window;
  } catch {
    return false;
  }
}

function ensureChrome(): void {
  if (document.querySelector(`link[${MARK}]`) !== null) return;
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = "/client/preview-inspector.css";
  link.setAttribute(MARK, "1");
  document.head.appendChild(link);
  badge = document.createElement("div");
  badge.className = "hh-preview-inspector-badge";
  badge.setAttribute(MARK, "badge");
  badge.hidden = true;
  document.documentElement.appendChild(badge);
}

function clearHover(): void {
  if (hover !== null) hover.classList.remove("hh-preview-inspector-hover");
  hover = null;
  if (badge !== null) badge.hidden = true;
}

function cssPath(el: Element): string {
  if (el.id !== "") return `#${cssEscape(el.id)}`;
  const parts: string[] = [];
  let node: Element | null = el;
  while (node !== null && node.nodeType === 1 && parts.length < 8) {
    let part = node.tagName.toLowerCase();
    if (node.id !== "") {
      parts.unshift(`#${cssEscape(node.id)}`);
      break;
    }
    const parent: Element | null = node.parentElement;
    if (parent !== null) {
      const tag = node.tagName;
      const same = [...parent.children].filter((child) => child.tagName === tag);
      if (same.length > 1) part += `:nth-of-type(${same.indexOf(node) + 1})`;
    }
    parts.unshift(part);
    node = parent;
  }
  return parts.join(" > ");
}

function cssEscape(value: string): string {
  if (typeof CSS !== "undefined" && typeof CSS.escape === "function") return CSS.escape(value);
  return value.replace(/[^a-zA-Z0-9_-]/g, "\\$&");
}

function sectionIdOf(el: Element): string {
  const section = el.closest("[data-section], section[id], [id]");
  if (section instanceof HTMLElement) {
    const named = section.getAttribute("data-section") ?? section.id;
    if (named.trim() !== "") return named.trim();
  }
  const heading = el.closest("section, article, main")?.querySelector("h1, h2, h3");
  return heading?.textContent?.trim().slice(0, 80) ?? "";
}

function clip(value: string, cap: number): string {
  return value.replace(/\s+/g, " ").trim().slice(0, cap);
}

function sanitizeHtml(value: string): string {
  return clip(
    value
      .replace(/<script[\s\S]*?<\/script>/gi, "")
      .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, ""),
    800,
  );
}

function routePath(): string {
  const path = window.location.pathname.replace(/^\/site-preview/, "") || "/";
  return path === "" ? "/" : path;
}

function capture(el: Element): InspectTarget {
  const rect = el.getBoundingClientRect();
  return {
    route: routePath(),
    selector: cssPath(el),
    tagName: el.tagName.toLowerCase(),
    textSnippet: clip(el.textContent ?? "", 240),
    outerHtmlSnippet: sanitizeHtml(el.outerHTML),
    sectionId: sectionIdOf(el),
    boundingBox: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
  };
}

function targetFromEvent(event: Event): HTMLElement | null {
  const node = event.target;
  if (!(node instanceof Element)) return null;
  if (node.closest(`[${MARK}]`) !== null) return null;
  return node instanceof HTMLElement ? node : node.parentElement;
}

function onMove(event: MouseEvent): void {
  if (!enabled) return;
  const el = targetFromEvent(event);
  if (el === null || el === document.body || el === document.documentElement) {
    clearHover();
    return;
  }
  if (hover !== el) {
    clearHover();
    hover = el;
    el.classList.add("hh-preview-inspector-hover");
  }
  if (badge !== null) {
    badge.hidden = false;
    badge.textContent = el.tagName.toLowerCase();
  }
}

function blockEvent(event: Event): void {
  if (!enabled) return;
  event.preventDefault();
  event.stopPropagation();
}

function onClick(event: MouseEvent): void {
  if (!enabled) return;
  const el = targetFromEvent(event);
  blockEvent(event);
  if (el === null) return;
  window.parent.postMessage({ type: "hh-preview-select", target: capture(el) }, window.location.origin);
}

function onSubmit(event: Event): void {
  blockEvent(event);
}

function setEnabled(next: boolean): void {
  enabled = next;
  document.documentElement.classList.toggle("hh-preview-inspector-on", enabled);
  if (!enabled) clearHover();
}

function onMessage(event: MessageEvent): void {
  if (event.origin !== window.location.origin) return;
  const data = event.data as { type?: unknown; enabled?: unknown };
  if (data?.type === "hh-preview-inspect") setEnabled(data.enabled === true);
}

function onKey(event: KeyboardEvent): void {
  if (event.key !== "Escape") return;
  if (!enabled) return;
  setEnabled(false);
  window.parent.postMessage({ type: "hh-preview-escape" }, window.location.origin);
}

if (inDeskPreview()) {
  ensureChrome();
  window.addEventListener("message", onMessage);
  document.addEventListener("mousemove", onMove, true);
  document.addEventListener("click", onClick, true);
  document.addEventListener("submit", onSubmit, true);
  document.addEventListener("keydown", onKey, true);
  window.parent.postMessage({ type: "hh-preview-ready" }, window.location.origin);
}
