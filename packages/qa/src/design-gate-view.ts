/**
 * Browser view used inside Playwright evaluate callbacks.
 * The QA package compiles without the DOM lib, so gates read the page
 * through this shape, the same way the mobile and reduced-motion checks do.
 */

export interface GateRect {
  x: number;
  y: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
  width: number;
  height: number;
}

export interface GateStyle {
  display: string;
  visibility: string;
  opacity: string;
  outlineWidth: string;
  outlineStyle: string;
  outlineOffset: string;
  boxShadow: string;
  fontWeight: string;
  fontSize: string;
  textTransform: string;
  touchAction: string;
  position: string;
  zoom?: string;
  fontSizeSet?: string;
}

export interface GateEl {
  id: string;
  tagName: string;
  className: string;
  hidden: boolean;
  width: number;
  height: number;
  clientWidth: number;
  textContent: string | null;
  innerText: string;
  href: string;
  dataset: { [key: string]: string | undefined; restoreAttempts?: string; dprCap?: string };
  classList: { contains: (name: string) => boolean };
  style: GateStyle & { fontSize: string; zoom?: string; transform: string; left: string };
  getAttribute: (name: string) => string | null;
  getBoundingClientRect: () => GateRect;
  closest: (selector: string) => GateEl | null;
  contains: (other: GateEl | GateNode | null) => boolean;
  querySelector: (selector: string) => GateEl | null;
  querySelectorAll: (selector: string) => GateNodeList;
  focus?: (opts?: { focusVisible?: boolean }) => void;
  scrollIntoView: (opts?: { block?: string; inline?: string }) => void;
  blur: () => void;
  click: () => void;
  addEventListener: (type: string, listener: (event: GateEvent) => void) => void;
  dispatchEvent: (event: GateEvent) => boolean;
  getContext: (type: string) => GateGl | null;
}

export interface GateNode {
  nodeType: number;
  textContent: string | null;
  parentElement: GateEl | null;
}

export interface GateRange {
  selectNodeContents: (node: GateNode) => void;
  getClientRects: () => GateRectList;
}

export interface GateRectList {
  length: number;
  [index: number]: GateRect | undefined;
}

export interface GateTreeWalker {
  nextNode: () => GateNode | null;
}

export interface GateNodeList {
  length: number;
  [index: number]: GateEl | undefined;
}

export interface GateEvent {
  defaultPrevented: boolean;
  preventDefault: () => void;
}

export interface GateGl {
  getExtension: (name: string) => { loseContext: () => void } | null;
}

export interface GateDoc {
  documentElement: GateEl & {
    clientWidth: number;
    scrollWidth: number;
    scrollHeight: number;
    style: GateEl["style"];
  };
  body: GateEl & { innerText: string; scrollWidth: number; innerHTML: string };
  activeElement: GateEl | null;
  querySelector: (selector: string) => GateEl | null;
  querySelectorAll: (selector: string) => GateNodeList;
  getElementById: (id: string) => GateEl | null;
  elementFromPoint: (x: number, y: number) => GateEl | null;
  createRange: () => GateRange;
  createTreeWalker: (root: GateEl, whatToShow: number) => GateTreeWalker;
}

export interface GatePaint {
  name: string;
  startTime: number;
}

export interface GateNav {
  domContentLoadedEventEnd: number;
}

export interface GateView {
  document: GateDoc;
  innerWidth: number;
  innerHeight: number;
  scrollY: number;
  location: { hash: string };
  performance: {
    now: () => number;
    getEntriesByType: (type: string) => Array<GatePaint & GateNav>;
    memory?: { usedJSHeapSize: number };
  };
  getComputedStyle: (el: GateEl) => GateStyle;
  requestAnimationFrame: (cb: () => void) => number;
  scrollTo: (x: number, y: number) => void;
  EventTarget: {
    prototype: {
      addEventListener: (
        this: unknown,
        type: string,
        listener: unknown,
        options?: boolean | { passive?: boolean },
      ) => void;
    };
  };
  HTMLCanvasElement: {
    prototype: {
      getContext: (this: unknown, type: string, options?: unknown) => unknown;
    };
  };
  Event: new (type: string, init?: { cancelable?: boolean }) => GateEvent;
  __hhNonPassive?: string[];
}
