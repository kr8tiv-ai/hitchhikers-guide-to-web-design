import assert from "node:assert/strict";
import { test } from "node:test";
import { emptyTaste, tasteRounds } from "@hitchhiker/engine";
import { renderTailoredGallery, renderTasteView } from "../src/flow/views.ts";
import { emptyFlow } from "@hitchhiker/engine";

test("taste finding shows two real previews and the four choice buttons", () => {
  const html = renderTasteView(emptyTaste(), emptyFlow());
  assert.match(html, /Do you like this one or this one\?/);
  assert.match(html, /I like this one/);
  assert.match(html, /Both/);
  assert.match(html, /Neither/);
  assert.match(html, /Skip taste finding/);
  assert.equal((html.match(/<img /g) ?? []).length, 2);
  assert.equal(html.includes("hh-site__tile"), false);
  assert.equal(tasteRounds().length, 4);
});

test("a gallery card renders a real preview instead of an abstract tile", () => {
  const html = renderTailoredGallery(
    [
      {
        id: "olson-kundig",
        industry: "other",
        styleWorld: "minimal-luxury",
        motionLevel: 2,
        name: "Olson Kundig",
        url: "https://olsonkundig.com/",
        source: "other",
        award: "none",
        noted: "Space is shown as a sequence of openings.",
        why: "Space is shown as a sequence of openings, and the copy stays shorter than the view.",
      },
    ],
    { round: 1, shown: [], reactions: [], skipped: false, continued: false, picks: [] },
    emptyTaste(),
  );
  assert.match(html, /<img class="hh-site__preview"/);
  assert.match(html, /\/gallery-preview\/olson-kundig\.jpg/);
  assert.match(html, /Love/);
  assert.match(html, /Not for me/);
  assert.match(html, /https:\/\/olsonkundig\.com\//);
  assert.equal(html.includes("hh-site__tile"), false);
  assert.equal(html.includes("<svg"), false);
  assert.match(html, /curated examples/);
});

test("the ready section view keeps the chosen designs and one Build action", async () => {
  const { renderSectionView } = await import("../src/flow/views.ts");
  const html = renderSectionView(
    {
      sections: [
        { id: "opening", title: "Opening", purpose: "Welcome", included: true },
        { id: "footer", title: "Footer", purpose: "Links", included: true },
      ],
      designing: true,
      index: 1,
      options: [{ id: "footer-1-a", letter: "A", title: "A · Full-screen picture", caption: "Links", imageRel: "footer-1-a.svg", prompt: "", status: "ready" }],
      picks: [
        { sectionId: "opening", optionId: "opening-1-a", title: "Opening A", look: "Full-screen welcome" },
        { sectionId: "footer", optionId: "footer-1-a", title: "Footer A", look: "Quiet links" },
      ],
      seams: [{ from: "opening", to: "footer", transition: "gentle-fade" }],
      awaitingTransition: false,
      useEverywhere: null,
      built: false,
      stale: [],
      changeNote: "",
      generation: 1,
      chosenTransition: "gentle-fade",
      imagineError: "",
      transitionNote: "",
      changeNoteSection: "",
      transitionError: "",
    },
    "Finca Directa",
  );
  assert.match(html, /data-phase="ready"/);
  assert.equal((html.match(/Build the site/g) ?? []).length, 1);
  assert.match(html, /Full-screen welcome/);
  assert.match(html, /Quiet links/);
});

test("the transition view shows both neighbouring designs and a retry when Imagine fails", async () => {
  const { renderSectionView } = await import("../src/flow/views.ts");
  const html = renderSectionView(
    {
      sections: [
        { id: "opening", title: "Opening", purpose: "Welcome", included: true },
        { id: "footer", title: "Footer", purpose: "Links", included: true },
      ],
      designing: true,
      index: 0,
      options: [],
      picks: [
        { sectionId: "opening", optionId: "opening-1-a", title: "Opening A", look: "Full-screen welcome" },
        { sectionId: "footer", optionId: "footer-1-a", title: "Footer A", look: "Quiet links" },
      ],
      seams: [],
      awaitingTransition: true,
      useEverywhere: null,
      built: false,
      stale: [],
      changeNote: "",
      generation: 1,
      chosenTransition: null,
      imagineError: "",
      transitionNote: "",
      changeNoteSection: "",
      transitionError: "Imagine could not draw the transition.",
    },
    "Finca Directa",
  );
  assert.match(html, /data-phase="transition"/);
  assert.match(html, /opening-1-a\.png/);
  assert.match(html, /footer-1-a\.png/);
  assert.match(html, /Full-screen welcome/);
  assert.match(html, /Quiet links/);
  assert.match(html, /Imagine could not draw the transition\./);
  assert.match(html, /transition-retry/);
  assert.match(html, /Retry/);
  assert.match(html, /Use this transition everywhere/);
});

test("the motion step asks how the site should move", async () => {
  const { renderMotionVideoStep } = await import("../src/flow/views.ts");
  const html = renderMotionVideoStep("motion");
  assert.match(html, /How should the site move\?/);
  assert.match(html, /Gentle fade/);
  assert.match(html, /data-phase="motion"/);
});
