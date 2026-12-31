/**
 * Self-contained motion and video choices for the chat step.
 * Buttons name styles, not tools. Each motion button can play a short preview.
 */

/// <reference lib="dom" />

import {
  MOTION_COPY,
  MOTION_STYLES,
  VIDEO_CHOICES,
  type MotionStyle,
  type VideoChoice,
} from "@hitchhiker/engine";

export const MOTION_ASK = "How should the site move?";
export const MOTION_HINT = "Each button plays a short preview. Pick one.";
export const VIDEO_ASK = "Where should video come from?";
export const OPENING_ASK = "What should the opening video show?";
export const ADDED_LABEL = "Added";

export function renderMotionVideoChoices(input: {
  motion?: MotionStyle | "";
  video?: VideoChoice | "";
  added?: readonly string[];
}): string {
  const motion = input.motion ?? "";
  const video = input.video ?? "";
  const tiles = MOTION_STYLES.map((style) => {
    const copy = MOTION_COPY[style];
    const picked = motion === style;
    return [
      `<button type="button" class="hh-motion-tile${picked ? " is-picked" : ""}" data-motion-style="${style}" aria-pressed="${picked ? "true" : "false"}">`,
      `<span class="hh-motion-tile__preview" data-motion-preview="${style}"></span>`,
      `<span class="hh-motion-tile__title">${copy.title}</span>`,
      `<span class="hh-motion-tile__detail">${copy.detail}</span>`,
      picked ? `<span class="hh-motion-tile__picked">Picked</span>` : "",
      `</button>`,
    ].join("");
  }).join("");
  const chips = VIDEO_CHOICES.map((choice) => {
    const on = video === choice;
    return `<button type="button" class="hh-video-chip${on ? " is-on" : ""}" data-video-choice="${choice}" aria-pressed="${on ? "true" : "false"}">${choice}</button>`;
  }).join("");
  const added = (input.added ?? [])
    .map((name) => `<li><span>${escapeHtml(name)}</span> <strong>${ADDED_LABEL}</strong></li>`)
    .join("");
  const opening =
    video !== "" && video !== "Photos only, no video"
      ? `<label class="hh-opening">${OPENING_ASK}<input name="opening" type="text" data-opening-video /></label>`
      : "";
  const uploadOn = video === "I will upload my own videos";
  const hidden = uploadOn ? "" : " hidden";
  return [
    `<section class="hh-motion-video" data-motion-video>`,
    `<h2>${MOTION_ASK}</h2>`,
    `<p>${MOTION_HINT}</p>`,
    `<div class="hh-motion-grid">${tiles}</div>`,
    `<h2>${VIDEO_ASK}</h2>`,
    `<div class="hh-video-chips">${chips}</div>`,
    opening,
    `<ul class="hh-added-list" data-added-list${hidden}>${added}</ul>`,
    `<label class="hh-upload"${hidden}>Upload videos or images<input type="file" data-motion-upload accept="image/*,video/mp4,video/webm,video/quicktime" /></label>`,
    `</section>`,
  ].join("");
}

export function playMotionPreview(host: HTMLElement, style: MotionStyle): () => void {
  const reduced = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  host.dataset.playing = style;
  if (reduced || style === "Still") {
    host.style.opacity = "1";
    host.style.transform = "none";
    return () => {
      delete host.dataset.playing;
    };
  }
  let frame = 0;
  let raf = 0;
  const tick = (): void => {
    frame += 1;
    if (style === "Gentle fade") {
      host.style.opacity = String(0.45 + 0.55 * (0.5 + 0.5 * Math.sin(frame / 12)));
    } else if (style === "Slow drift") {
      host.style.transform = `translateX(${Math.sin(frame / 18) * 8}px)`;
    } else {
      host.style.transform = `scale(${1 + Math.sin(frame / 20) * 0.04})`;
    }
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  return () => {
    cancelAnimationFrame(raf);
    host.style.opacity = "1";
    host.style.transform = "none";
    delete host.dataset.playing;
  };
}

export function markUploadAdded(input: HTMLInputElement, list: HTMLElement, name: string): void {
  const item = document.createElement("li");
  item.innerHTML = `<span></span> <strong>${ADDED_LABEL}</strong>`;
  const label = item.querySelector("span");
  if (label !== null) label.textContent = name;
  list.append(item);
  input.value = "";
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
