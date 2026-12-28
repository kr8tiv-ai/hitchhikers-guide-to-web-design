/**
 * Owner-uploaded sketch files stay byte-for-byte identical when a parent
 * design changes and generated cache metadata is cleared.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  addCompCandidate,
  approveComp,
  compCandidateRel,
  draftComps,
  writeDesignLock,
} from "../src/index.ts";
import { removeTempDir } from "./remove-temp.ts";

const WHEN = "2026-12-27T12:00:00.000Z";
const HOME_AND_VISIT = `# Sitemap

## Primary

- Home at /
  - still water
- Visit at /visit
  - arrival

## Footer

- Privacy at /privacy
  - legal
`;

function tempDir(): string {
  return mkdtempSync(path.join(tmpdir(), "hh-comp-upload-cache-"));
}

function png(label: string): Uint8Array {
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.from(label)]);
}

function jpeg(label: string): Uint8Array {
  return Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.from(label), Buffer.from([0xd9])]);
}

function webp(label: string): Uint8Array {
  return Buffer.concat([
    Buffer.from("RIFF"),
    Buffer.from([0x10, 0x00, 0x00, 0x00]),
    Buffer.from("WEBP"),
    Buffer.from(label),
  ]);
}

function writeProject(dir: string): void {
  mkdirSync(path.join(dir, ".hitchhiker"), { recursive: true });
  writeFileSync(path.join(dir, ".hitchhiker", "sitemap.md"), HOME_AND_VISIT, "utf8");
  writeFileSync(path.join(dir, "DESIGN.md"), "# Design\n\n## Brand idea\n\nA still lake.\n", "utf8");
  writeDesignLock(dir, "quiet", WHEN);
  writeFileSync(
    path.join(dir, ".hitchhiker", "config.json"),
    `${JSON.stringify({ design: { comps: { explore: true } } })}\n`,
    "utf8",
  );
}

function drawingProvider(): {
  generateImage(req: { model: string; prompt: string; aspect: string; n: number }): Promise<{ b64: string }[]>;
} {
  let serial = 0;
  return {
    async generateImage() {
      serial += 1;
      return [{ b64: Buffer.from(png(`sketch-${serial}`)).toString("base64") }];
    },
  };
}

test("parent cache invalidation leaves uploaded png, jpg, and webp bytes unchanged", async () => {
  const dir = tempDir();
  try {
    writeProject(dir);
    const provider = drawingProvider();
    await draftComps(dir, { provider });
    approveComp(dir, "/", "desktop", compCandidateRel("/", "desktop", 1));
    for (let index = 1; index <= 3; index += 1) {
      const rel = compCandidateRel("/visit", "desktop", index);
      writeFileSync(path.join(dir, ...rel.split("/")), Buffer.alloc(0));
    }
    await draftComps(dir, { provider });
    const visitState = JSON.parse(readFileSync(path.join(dir, ".hitchhiker", "comps.json"), "utf8")) as {
      pages: { route: string; views: { desktop?: { parentSha?: string } } }[];
    };
    const visit = visitState.pages.find((page) => page.route === "/visit");
    assert.equal(typeof visit?.views.desktop?.parentSha, "string");

    const uploads = [
      { ext: ".png", bytes: png("owner-png-bytes") },
      { ext: ".jpg", bytes: jpeg("owner-jpg-bytes") },
      { ext: ".webp", bytes: webp("owner-webp-bytes") },
    ] as const;
    const saved: { rel: string; bytes: Buffer }[] = [];
    for (const upload of uploads) {
      const rel = addCompCandidate(dir, "/visit", "desktop", upload.bytes, upload.ext);
      saved.push({ rel, bytes: Buffer.from(readFileSync(path.join(dir, ...rel.split("/")))) });
    }
    const approvedUpload = saved[1];
    assert.ok(approvedUpload);
    approveComp(dir, "/visit", "desktop", approvedUpload.rel);

    approveComp(dir, "/", "desktop", compCandidateRel("/", "desktop", 2));
    await draftComps(dir, { provider });

    for (const item of saved) {
      const after = readFileSync(path.join(dir, ...item.rel.split("/")));
      assert.equal(after.equals(item.bytes), true, item.rel);
      assert.equal(after.byteLength > 0, true, item.rel);
    }
    const approvedCopy = readFileSync(path.join(dir, ...approvedUpload.rel.split("/")));
    assert.equal(approvedCopy.equals(approvedUpload.bytes), true);
  } finally {
    removeTempDir(dir);
  }
});
