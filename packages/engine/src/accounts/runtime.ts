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
const detail = document.querySelector("[data-listing-detail]");
const LIMIT = ${JSON.stringify(VIDEO_LIMIT_LINE)};
const PHOTO_MAX = ${PHOTO_MAX_BYTES};
const VIDEO_MAX = ${VIDEO_MAX_BYTES};
const NOT_LIVE = ${JSON.stringify(NOT_LIVE_LINE)};
const OP_KEY = "hh-listing-op";
const DRAFT_KEY = "hh-listing-draft";
let session = null;

function say(text) {
  if (status) status.textContent = text;
}

function setControls(ready) {
  for (const node of document.querySelectorAll("[data-sign-up] button, [data-sign-in] button, [data-reset] button, [data-listing] button, [data-sign-out]")) {
    if (node instanceof HTMLButtonElement) node.disabled = !ready;
  }
}

function headers(auth) {
  const anonToken = config.anonKey.startsWith("sb_publishable_") ? null : config.anonKey;
  const token = auth && session ? session.access_token : anonToken;
  return {
    apikey: config.anonKey,
    ...(token === null ? {} : { Authorization: "Bearer " + token }),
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

function operationId(key) {
  const saved = window.sessionStorage.getItem(key);
  if (saved) return saved;
  const next = (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : String(Date.now());
  window.sessionStorage.setItem(key, next);
  return next;
}

function storagePath(path) {
  return path.split("/").map(encodeURIComponent).join("/");
}

async function mediaFor(listingId) {
  const rows = await api("/rest/v1/listing_media?listing_id=eq." + encodeURIComponent(listingId) + "&select=path,kind", {
    headers: headers(false),
  });
  return Array.isArray(rows) ? rows : [];
}

async function signedMediaUrl(path) {
  const endpoint = "/storage/v1/object/sign/listing-media/" + storagePath(path);
  const reply = await api(endpoint, {
    method: "POST",
    headers: headers(false),
    body: JSON.stringify({ expiresIn: 300 }),
  });
  const signed = reply?.signedURL;
  if (typeof signed !== "string" || !signed.includes("?token=")) throw new Error("Media link unavailable.");
  // Use the known, encoded object path even when a file name contains # or spaces.
  return config.url + endpoint + signed.slice(signed.lastIndexOf("?token="));
}

let detailRequest = 0;
async function showDetail(row) {
  if (!detail) return;
  const request = ++detailRequest;
  const media = await mediaFor(row.id);
  const photo = media.find((item) => String(item.kind || "").startsWith("image/"));
  const selected = media.filter((item) => item === photo || item.kind === "video/mp4" || item.kind === "video/webm");
  const urls = new Map(await Promise.all(selected.map(async (item) => [
    item.path, await signedMediaUrl(item.path).catch(() => ""),
  ])));
  if (request !== detailRequest) return;
  const src = photo ? urls.get(photo.path) : "";
  detail.hidden = false;
  detail.replaceChildren();
  const title = document.createElement("h2");
  title.textContent = row.title;
  const place = document.createElement("p");
  place.textContent = row.place || "";
  const body = document.createElement("p");
  body.setAttribute("data-listing-body", "");
  body.textContent = row.body || "";
  detail.append(title, place, body);
  if (selected.some((item) => !urls.get(item.path))) {
    const warning = document.createElement("p");
    warning.textContent = "Some media could not load. Reopen this listing to try again.";
    detail.append(warning);
  }
  if (src !== "") {
    const image = document.createElement("img");
    image.setAttribute("data-listing-photo", "");
    image.src = src;
    image.alt = row.title;
    detail.append(image);
  }
  for (const item of media) {
    if (item.kind !== "video/mp4" && item.kind !== "video/webm") continue;
    if (!urls.get(item.path)) continue;
    const video = document.createElement("video");
    video.setAttribute("data-listing-video", "");
    video.setAttribute("aria-label", row.title);
    video.controls = true;
    video.playsInline = true;
    video.preload = "metadata";
    video.src = urls.get(item.path);
    detail.append(video);
  }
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
    const open = document.createElement("button");
    open.type = "button";
    open.textContent = row.title + (row.place ? " · " + row.place : "");
    open.addEventListener("click", () => showDetail(row).catch((error) => say(error instanceof Error ? error.message : "That listing did not open.")));
    item.append(open);
    if (session && session.user && session.user.id === row.owner) {
      const edit = document.createElement("button");
      edit.type = "button";
      edit.textContent = "Edit listing";
      edit.setAttribute("data-owner-action", "");
      edit.addEventListener("click", () => editListing(row));
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "Remove listing";
      remove.setAttribute("data-owner-action", "");
      remove.addEventListener("click", async () => {
        remove.disabled = true;
        try {
          await removeListing(row);
        } catch {
          say("The listing could not be removed. Check your connection and try Remove listing again.");
        } finally {
          remove.disabled = false;
        }
      });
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

async function removeListing(row) {
  const account = session;
  if (!account || !account.user || account.user.id !== row.owner) throw new Error("Sign in as the listing owner.");
  const id = encodeURIComponent(row.id);
  const owner = "&owner=eq." + encodeURIComponent(row.owner);
  const media = await api("/rest/v1/listing_media?listing_id=eq." + id + owner + "&select=owner,listing_id,path", {
    headers: headers(true),
  });
  if (!Array.isArray(media) || account !== session) throw new Error("Could not verify the listing attachments.");
  const paths = media.map((item) => {
    const parts = String(item.path || "").split("/");
    if (item.owner !== row.owner || item.listing_id !== row.id || parts.length !== 3 ||
        parts[0] !== row.owner || parts[1] !== row.id || !parts[2] || parts[2] === "." || parts[2] === ".." ||
        parts[2].includes("\\\\")) throw new Error("Invalid attachment path.");
    return item.path;
  });
  // Deleting the row cascades its metadata, so keep those paths available if storage fails.
  if (paths.length > 0) {
    await api("/storage/v1/object/listing-media", {
      method: "DELETE",
      headers: headers(true),
      body: JSON.stringify({ prefixes: paths }),
    });
  }
  if (account !== session) throw new Error("Sign in as the listing owner.");
  await api("/rest/v1/listings?id=eq." + id + owner, {
    method: "DELETE",
    headers: headers(true),
  });
  say("Listing removed.");
  if (detail) {
    detail.hidden = true;
    detail.replaceChildren();
  }
  await browse("");
}

async function uploadMedia(listingId, file) {
  const account = session;
  const objectPath = session.user.id + "/" + listingId + "/" + file.name;
  const reply = await fetch(config.url + "/storage/v1/object/listing-media/" + storagePath(objectPath), {
    method: "POST",
    headers: {
      apikey: config.anonKey,
      Authorization: "Bearer " + session.access_token,
      "Content-Type": file.type,
      "x-upsert": "true",
    },
    body: file,
  });
  if (!reply.ok) throw new Error("The photo or video did not upload.");
  if (account !== session) throw new Error("Sign in again to finish this listing.");
  await api("/rest/v1/listing_media?on_conflict=listing_id,path", {
    method: "POST",
    headers: { ...headers(true), Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({
      listing_id: listingId,
      owner: session.user.id,
      path: objectPath,
      kind: file.type,
      bytes: file.size,
    }),
  });
}

function listingFields(data) {
  return {
    title: String(data.get("title") || "").trim(),
    place: String(data.get("place") || "").trim(),
    body: String(data.get("body") || "").trim(),
  };
}

async function getOrCreateDraft(data, scope) {
  const submissionId = operationId(OP_KEY + scope);
  const saved = window.sessionStorage.getItem(DRAFT_KEY + scope);
  if (saved) return { id: saved, submissionId };
  const created = await api("/rest/v1/listings?on_conflict=owner,submission_id", {
    method: "POST",
    headers: { ...headers(true), Prefer: "resolution=merge-duplicates,return=representation" },
    body: JSON.stringify({
      owner: session.user.id,
      ...listingFields(data),
      published: false,
      submission_id: submissionId,
    }),
  });
  const listing = Array.isArray(created) ? created[0] : created;
  if (!listing || !listing.id) throw new Error("The listing draft was not saved.");
  window.sessionStorage.setItem(DRAFT_KEY + scope, listing.id);
  return { id: listing.id, submissionId };
}

function bind(selector, handler) {
  const form = document.querySelector(selector);
  if (!(form instanceof HTMLFormElement)) return;
  let saving = false;
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (saving) return;
    saving = selector === "[data-listing]" || selector === "[data-new-password]";
    const button = saving ? form.querySelector("button") : null;
    if (button) button.disabled = true;
    try {
      await handler(new FormData(form));
    } catch (error) {
      say(error instanceof Error ? error.message : "That step failed.");
    } finally {
      saving = false;
      if (button) button.disabled = false;
    }
  });
}

// The recovery link grants access to one password update in this page.
// Remove its credentials from the address bar and never persist them.
function bindRecovery() {
  const form = document.querySelector("[data-new-password]");
  if (!(form instanceof HTMLFormElement)) return;
  let recoveryToken = "";
  function readLink() {
    const params = new URLSearchParams(location.hash.slice(1));
    if (params.get("type") !== "recovery" && !params.has("error_code")) return;
    history.replaceState(history.state, "", location.pathname + location.search);
    recoveryToken = params.has("error_code") ? "" : params.get("access_token") || "";
    form.reset();
    form.hidden = !recoveryToken;
    if (form.hidden) {
      say("This reset link is invalid or expired. Request a new email.");
      return;
    }
    say("Choose a new password.");
    form.querySelector("input")?.focus();
  }
  bind("[data-new-password]", async (data) => {
    if (!recoveryToken) throw new Error("Request a new reset email.");
    const password = data.get("password");
    if (!password || password !== data.get("confirm")) throw new Error("Enter the same new password twice.");
    await api("/auth/v1/user", {
      method: "PUT",
      headers: { ...headers(false), Authorization: "Bearer " + recoveryToken },
      body: JSON.stringify({ password }),
    });
    recoveryToken = "";
    session = null;
    form.reset();
    form.hidden = true;
    say("Password changed. Sign in with your new password.");
  });
  readLink();
  window.addEventListener("hashchange", readLink);
}

setControls(false);
if (!config.live || !config.url || !config.anonKey) {
  say(NOT_LIVE);
} else {
  say("Sign in to manage your listings. " + LIMIT);
  setControls(true);
  bindRecovery();
  bind("[data-sign-up]", async (data) => {
    const created = await api("/auth/v1/signup", {
      method: "POST",
      headers: headers(false),
      body: JSON.stringify({ email: String(data.get("email") || ""), password: String(data.get("password") || "") }),
    });
    const confirm = !created?.access_token && (created?.confirmation_sent_at || created?.user?.confirmation_sent_at);
    say(confirm ? "Check your email to confirm your account before signing in." : "Account created. Sign in to add a listing.");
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
  if (signOut) signOut.addEventListener("click", async () => {
    const auth = session ? headers(true) : null;
    session = null;
    for (const action of document.querySelectorAll("[data-owner-action]")) action.remove();
    say("Signed out.");
    if (!auth) return;
    try {
      await api("/auth/v1/logout?scope=local", { method: "POST", headers: auth });
    } catch {
      if (!session) say("Signed out on this page. The service could not confirm sign-out.");
    }
  });
  bind("[data-reset]", async (data) => {
    const returnTo = location.origin + location.pathname;
    await api("/auth/v1/recover?redirect_to=" + encodeURIComponent(returnTo), {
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
    const file = data.get("media");
    if (file instanceof File && file.size > 0) {
      const problem = allowedFile(file);
      if (problem !== "") throw new Error(problem);
    }
    const account = session;
    const scope = ":" + config.url + ":" + account.user.id;
    const draft = await getOrCreateDraft(data, scope);
    if (account !== session) throw new Error("Sign in again to finish this listing.");
    if (file instanceof File && file.size > 0) await uploadMedia(draft.id, file);
    if (account !== session) throw new Error("Sign in again to finish this listing.");
    await api("/rest/v1/listings?id=eq." + encodeURIComponent(draft.id), {
      method: "PATCH",
      headers: { ...headers(true), Prefer: "return=minimal" },
      body: JSON.stringify({ ...listingFields(data), published: true }),
    });
    window.sessionStorage.removeItem(OP_KEY + scope);
    window.sessionStorage.removeItem(DRAFT_KEY + scope);
    say("Listing saved.");
    await browse("");
  });
  browse("").catch((error) => say(error instanceof Error ? error.message : NOT_LIVE));
}
`;
}
