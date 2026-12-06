/**
 * Source-text helpers for AI Study Sets.
 * Leaf module (external imports only) so it can be unit tested with node --experimental-strip-types.
 */
import { createHash } from "node:crypto";
import sanitizeHtml from "sanitize-html";

export const STUDY_MIN_NOTES_CHARS = 200;
export const STUDY_MAX_SOURCE_CHARS = 20000;
export const STUDY_CHUNK_CHARS = 12000;

function decodeEntities(value: string) {
  return value
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

export function normalizeStudyText(value: string) {
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    .replace(/\r\n?/g, "\n")
    .replace(/[\t\f\v \u00a0]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Strips rich-text lesson HTML to plain text. Output is for the AI prompt and text-node rendering only. */
export function htmlToPlainText(html: string) {
  const spaced = html
    .replace(/<\s*br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|ul|ol|h[1-6]|tr|table|blockquote|pre)>/gi, "\n");
  const stripped = sanitizeHtml(spaced, {
    allowedTags: [],
    allowedAttributes: {},
    disallowedTagsMode: "discard"
  });
  return normalizeStudyText(decodeEntities(stripped));
}

/** Stable fingerprint of the normalized source text; used to cache generations per lesson. */
export function studySourceHash(text: string) {
  return createHash("sha256").update(normalizeStudyText(text)).digest("hex");
}

/** Splits long text on paragraph boundaries into chunks of at most maxChars. */
export function splitStudyText(text: string, maxChars: number = STUDY_CHUNK_CHARS) {
  const clean = normalizeStudyText(text);
  if (!clean) return [] as string[];
  if (clean.length <= maxChars) return [clean];

  const chunks: string[] = [];
  let current = "";
  const flush = () => {
    if (current.trim()) chunks.push(current.trim());
    current = "";
  };

  for (const paragraph of clean.split(/\n{2,}/)) {
    if (paragraph.length > maxChars) {
      flush();
      for (let index = 0; index < paragraph.length; index += maxChars) {
        chunks.push(paragraph.slice(index, index + maxChars));
      }
      continue;
    }
    if (current && current.length + paragraph.length + 2 > maxChars) flush();
    current = current ? current + "\n\n" + paragraph : paragraph;
  }
  flush();
  return chunks;
}
