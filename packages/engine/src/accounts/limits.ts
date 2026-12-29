/** Photo and video limits for listings. Tell the user the video size before upload. */

export const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"] as const;
export const VIDEO_TYPES = ["video/mp4", "video/webm"] as const;
export const PHOTO_MAX_BYTES = 8 * 1024 * 1024;
export const VIDEO_MAX_BYTES = 50 * 1024 * 1024;

export const VIDEO_LIMIT_LINE = "A listing video can be up to 50 MB. Photos can be up to 8 MB.";

export interface UploadCheck {
  ok: boolean;
  reason: string;
}

export function checkListingUpload(type: string, size: number): UploadCheck {
  const mime = type.trim().toLowerCase();
  if ((PHOTO_TYPES as readonly string[]).includes(mime)) {
    if (size <= 0) return { ok: false, reason: "The photo is empty." };
    if (size > PHOTO_MAX_BYTES) return { ok: false, reason: "The photo is larger than 8 MB." };
    return { ok: true, reason: "" };
  }
  if ((VIDEO_TYPES as readonly string[]).includes(mime)) {
    if (size <= 0) return { ok: false, reason: "The video is empty." };
    if (size > VIDEO_MAX_BYTES) return { ok: false, reason: "The video is larger than 50 MB." };
    return { ok: true, reason: "" };
  }
  return { ok: false, reason: "Use a JPEG, PNG, WebP, GIF, MP4, or WebM file." };
}
