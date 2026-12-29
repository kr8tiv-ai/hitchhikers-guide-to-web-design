/**
 * Browser runtime for listings. Talks to the connected backend with the
 * public anon key. Passwords stay in the form and the auth service.
 */

import { NOT_LIVE_LINE } from "./backend.ts";
import { PHOTO_MAX_BYTES, VIDEO_LIMIT_LINE, VIDEO_MAX_BYTES } from "./limits.ts";

export function listingsRuntimeJs(): string {
  return `/* Listing runtime. Uses the public anon key only. Never a service-role secret. */
const config = JSON.parse(document.querySelector("[data-backend]")?.textContent || "{}");
const status = document.querySelector("[data-accounts-status]");
const list = document.querySelector("[data-listings]");
const LIMIT = ${JSON.stringify(VIDEO_LIMIT_LINE)};
const PHOTO_MAX = ${PHOTO_MAX_BYTES};
const VIDEO_MAX = ${VIDEO_MAX_BYTES};
const NOT_LIVE = ${JSON.stringify(NOT_LIVE_LINE)};
let session = null;

function say(text) {
  if (status) status.textContent = text;
}

function headers(auth) {
  const token = auth && session ? session.access_token : config.anonKey;
  return {
    apikey: config.anonKey,
    Authorization: "Bearer " + token,
    "Content-Type": "application/json",
  };
}

async function api(path, options) {
  const reply = await fetch(config.url + path, options);
  const text = await reply.text();
  let body = null;
  try { body = text === "" ? null : JSON.parse(text); } catch { body = text; }
  if (!reply.ok) {
    const message = body && typeof body === "object" ? (body.msg || body.error_description || body.message || body.error) : "";
    throw new Error(message || "The database and sign-in service did not accept that request.");
  }
  return body;
}

function allowedFile(file) {
  const type = (file.type || "").toLowerCase();
  const photo = type === "image/jpeg" || type === "image/png" || type === "image/webp" || type === "image/gif";
  const video = type === "video/mp4" || type === "video/webm";
  if (!photo && !video) return "Use a JPEG, PNG, WebP, GIF, MP4, or WebM file.";
  if (file.size <= 0) return photo ? "The photo is empty." : "The video is empty.";
  if (photo && file.size > PHOTO_MAX) return "The photo is larger than 8 MB.";
  if (video && file.size > VIDEO_MAX) return "The video is larger than 50 MB.";
  return "";
}

async function browse(filter) {
  const rows = await api("/rest/v1/listings?published=eq.true&select=id,title,body,place,owner", {
    headers: headers(false),
  });
  const needle = (filter || "").trim().toLowerCase();
  const shown = (Array.isArray(rows) ? rows : []).filter((row) => {
    if (needle === "") return true;
    return (String(row.title) + " " + String(row.body) + " " + String(row.place)).toLowerCase().includes(needle);
  });
  if (!list) return;
  list.replaceChildren();
  for (const row of shown) {
    const item = document.createElement("li");
    item.textContent = row.title + (row.place ? " · " + row.place : "");
    if (session && session.user && session.user.id === row.owner) {
      const edit = document.createElement("button");
      edit.type = "button";
      edit.textContent = "Edit listing";
      edit.addEventListener("click", () => editListing(row));
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "Remove listing";
      remove.addEventListener("click", () => removeListing(row.id));
      item.append(edit, remove);
    }
    list.append(item);
  }
}

async function editListing(row) {
  const title = window.prompt("Listing title", row.title);
  if (title === null || title.trim() === "") return;
  await api("/rest/v1/listings?id=eq." + encodeURIComponent(row.id), {
    method: "PATCH",
    headers: { ...headers(true), Prefer: "return=minimal" },
    body: JSON.stringify({ title: title.trim() }),
  });
  await browse("");
}

async function removeListing(id) {
  await api("/rest/v1/listings?id=eq." + encodeURIComponent(id), {
    method: "DELETE",
    headers: headers(true),
  });
  await browse("");
}

async function uploadMedia(listingId, file) {
  const problem = allowedFile(file);
  if (problem !== "") throw new Error(problem);
  const objectPath = session.user.id + "/" + listingId + "/" + file.name;
  const reply = await fetch(config.url + "/storage/v1/object/listing-media/" + objectPath, {
    method: "POST",
    headers: {
      apikey: config.anonKey,
      Authorization: "Bearer " + session.access_token,
      "Content-Type": file.type,
    },
    body: file,
  });
  if (!reply.ok) throw new Error("The photo or video did not upload.");
  await api("/rest/v1/listing_media", {
    method: "POST",
    headers: { ...headers(true), Prefer: "return=minimal" },
    body: JSON.stringify({
      listing_id: listingId,
      owner: session.user.id,
      path: objectPath,
      kind: file.type,
      bytes: file.size,
    }),
  });
}

function bind(selector, handler) {
  const form = document.querySelector(selector);
  if (!(form instanceof HTMLFormElement)) return;
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    handler(new FormData(form)).catch((error) => say(error instanceof Error ? error.message : "That step failed."));
  });
}

if (!config.live || !config.url || !config.anonKey) {
  say(NOT_LIVE);
} else {
  say("Sign-in is ready. " + LIMIT);
  bind("[data-sign-up]", async (data) => {
    await api("/auth/v1/signup", {
      method: "POST",
      headers: headers(false),
      body: JSON.stringify({ email: String(data.get("email") || ""), password: String(data.get("password") || "") }),
    });
    say("Account created. Sign in to add a listing.");
  });
  bind("[data-sign-in]", async (data) => {
    session = await api("/auth/v1/token?grant_type=password", {
      method: "POST",
      headers: headers(false),
      body: JSON.stringify({ email: String(data.get("email") || ""), password: String(data.get("password") || "") }),
    });
    say("Signed in.");
    await browse("");
  });
  const signOut = document.querySelector("[data-sign-out]");
  if (signOut) signOut.addEventListener("click", () => {
    session = null;
    say("Signed out.");
  });
  bind("[data-reset]", async (data) => {
    await api("/auth/v1/recover", {
      method: "POST",
      headers: headers(false),
      body: JSON.stringify({ email: String(data.get("email") || "") }),
    });
    say("If that email has an account, a reset message is on the way.");
  });
  bind("[data-filter]", async (data) => {
    await browse(String(data.get("q") || ""));
  });
  bind("[data-listing]", async (data) => {
    if (!session || !session.user) throw new Error("Sign in to change a listing.");
    const created = await api("/rest/v1/listings", {
      method: "POST",
      headers: { ...headers(true), Prefer: "return=representation" },
      body: JSON.stringify({
        owner: session.user.id,
        title: String(data.get("title") || "").trim(),
        place: String(data.get("place") || "").trim(),
        body: String(data.get("body") || "").trim(),
        published: true,
      }),
    });
    const listing = Array.isArray(created) ? created[0] : created;
    const file = data.get("media");
    if (file instanceof File && file.size > 0 && listing && listing.id) await uploadMedia(listing.id, file);
    say("Listing saved.");
    await browse("");
  });
  browse("").catch((error) => say(error instanceof Error ? error.message : NOT_LIVE));
}
`;
}
