import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { prepareChatSectionMedia } from "../src/guide/chat-section-media.ts";
import { chatSectionVideoRel } from "../src/guide/chat-section-media.ts";
import { writeSectionMedia } from "../src/guide/section-media.ts";
import { removeTempDir } from "./remove-temp.ts";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

test("explicit section media takes precedence over stale videos without deleting files", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-section-media-choice-"));
  try {
    mkdirSync(path.join(dir, ".hitchhiker", "uploads"), { recursive: true });
    mkdirSync(path.join(dir, "public", "sections"), { recursive: true });
    writeFileSync(path.join(dir, ".hitchhiker", "interview.json"), "[]\n");
    writeFileSync(path.join(dir, ".hitchhiker", "section-design.json"), `${JSON.stringify({
      sections: [{ id: "opening", title: "Opening", purpose: "Welcome visitors", included: true }],
      options: [{ id: "opening-a", title: "Opening", caption: "Welcome", imageRel: "", status: "ready" }],
      picks: [{ sectionId: "opening", optionId: "opening-a", title: "Opening" }],
      seams: [],
    })}\n`);
    const photo = path.join(dir, ".hitchhiker", "uploads", "new.png");
    const oldVideo = path.join(dir, ".hitchhiker", "uploads", "old.mp4");
    const newVideo = path.join(dir, ".hitchhiker", "uploads", "new.webm");
    writeFileSync(photo, PNG);
    writeFileSync(oldVideo, "original old video");
    writeFileSync(newVideo, "original new video");
    const copiedOld = path.join(dir, "public", "sections", "opening-bg.mp4");
    writeFileSync(copiedOld, "stale copy");

    writeSectionMedia(dir, { opening: { kind: "image", file: ".hitchhiker/uploads/new.png" } });
    await prepareChatSectionMedia(dir);
    assert.equal(chatSectionVideoRel(dir, "opening"), "");
    assert.equal(existsSync(copiedOld), true);
    assert.equal(existsSync(photo), true);

    writeFileSync(copiedOld, "stale copy");
    writeSectionMedia(dir, { opening: { kind: "video", file: ".hitchhiker/uploads/new.webm" } });
    await prepareChatSectionMedia(dir);
    assert.equal(chatSectionVideoRel(dir, "opening"), "public/sections/opening-bg.webm");
    assert.equal(existsSync(copiedOld), true);
    assert.equal(readFileSync(newVideo, "utf8"), "original new video");
    assert.equal(readFileSync(oldVideo, "utf8"), "original old video");
  } finally {
    removeTempDir(dir);
  }
});
