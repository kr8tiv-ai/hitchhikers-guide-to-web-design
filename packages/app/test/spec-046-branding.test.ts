import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { color, contrastRatio } from "../src/design/tokens.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const src = path.resolve(here, "../src");

test("app chrome uses gallery white, Inter, and no tan rust or serif", () => {
  const tokens = readFileSync(path.join(src, "design", "tokens.css"), "utf8");
  const typeCss = readFileSync(path.join(src, "design", "type.css"), "utf8");
  const gallery = readFileSync(path.join(src, "design", "gallery.css"), "utf8");
  assert.match(tokens, /--color-surface-light:\s*#f6f6f4;/);
  assert.match(tokens, /--font-text:\s*"Inter"/);
  assert.match(typeCss, /font-family: "Inter"/);
  assert.equal(/Literata/.test(tokens), false);
  assert.equal(/,\s*serif/.test(tokens), false);
  assert.equal(/#f3ebdd|#8e2f1a|#e6a15c/.test(tokens), false);
  assert.match(gallery, /Inter/);
  assert.ok(contrastRatio(color.ink.light, color.surface.light) >= 4.5);
  assert.ok(contrastRatio(color.muted.light, color.surface.light) >= 4.5);
  const mark = readFileSync(path.resolve(here, "../public/brand/logo-mark.svg"), "utf8");
  assert.match(mark, /#111418/);
  assert.equal(/thumbs-up|thumb/i.test(mark), false);
});
