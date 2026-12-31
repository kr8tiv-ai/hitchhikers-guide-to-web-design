/**
 * Play a short motion preview on the chat tiles.
 * Reduced motion keeps the still.
 */

const stops = new WeakMap<HTMLElement, () => void>();

export function bindMotionVideo(root: ParentNode = document): void {
  root.querySelectorAll("[data-motion-style]").forEach((node) => {
    if (!(node instanceof HTMLElement)) return;
    const preview = node.querySelector("[data-motion-preview]");
    if (!(preview instanceof HTMLElement)) return;
    const play = (): void => {
      stops.get(preview)?.();
      stops.set(preview, playMotionPreview(preview, node.getAttribute("data-motion-style") ?? ""));
    };
    node.addEventListener("mouseenter", play);
    node.addEventListener("focus", play);
    node.addEventListener("click", play);
    node.addEventListener("mouseleave", () => {
      stops.get(preview)?.();
    });
  });
  const opening = root.querySelector("[data-opening-video]");
  const draft = root.querySelector("#hh-card-draft");
  if (opening instanceof HTMLInputElement && draft instanceof HTMLTextAreaElement) {
    opening.addEventListener("input", () => {
      draft.value = opening.value;
      draft.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
}

function playMotionPreview(host: HTMLElement, style: string): () => void {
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

if (typeof document !== "undefined") {
  bindMotionVideo(document);
  const question = document.querySelector('[data-region="question"]');
  if (question !== null) {
    const observer = new MutationObserver(() => bindMotionVideo(question));
    observer.observe(question, { childList: true, subtree: true });
  }
}
