import test from "node:test";
import assert from "node:assert/strict";
import {
  CLASS_CHAT_ATTACHMENT_ACCEPT,
  isAllowedClassChatMimeType,
  resolveClassChatMimeType
} from "../src/lib/class-chat-files.ts";

test("Class Chat attachments allow safe documents, images, and text formats", () => {
  for (const mimeType of [
    "application/pdf",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "image/jpeg",
    "image/png",
    "image/webp",
    "text/plain",
    "text/csv"
  ]) {
    assert.equal(isAllowedClassChatMimeType(mimeType), true, mimeType);
  }
  assert.match(CLASS_CHAT_ATTACHMENT_ACCEPT, /\.pdf/);
  assert.match(CLASS_CHAT_ATTACHMENT_ACCEPT, /\.docx/);
});

test("Class Chat attachments reject active web and vector formats", () => {
  for (const mimeType of ["text/html", "image/svg+xml", "application/javascript", "application/x-msdownload"]) {
    assert.equal(isAllowedClassChatMimeType(mimeType), false, mimeType);
  }
  assert.equal(resolveClassChatMimeType("payload.html", "application/octet-stream"), null);
  assert.equal(resolveClassChatMimeType("drawing.svg", "image/svg+xml"), null);
});

test("Class Chat attachment type falls back to known file extensions when browser MIME is generic", () => {
  assert.equal(resolveClassChatMimeType("notes.pdf", "application/octet-stream"), "application/pdf");
  assert.equal(resolveClassChatMimeType("project.docx", ""), "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
  assert.equal(resolveClassChatMimeType("unknown.bin", "application/octet-stream"), null);
  assert.equal(resolveClassChatMimeType("report.csv", "text/html"), null);
  assert.equal(resolveClassChatMimeType("malware.exe", "application/pdf"), null);
  assert.equal(resolveClassChatMimeType("malware.exe", "application/octet-stream"), null);
  assert.equal(resolveClassChatMimeType("renamed.exe", "application/pdf"), null);
});
