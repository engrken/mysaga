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

test("Class Chat message and attachment handlers keep DB work under the session-version principal lock", async () => {
  const { readFile } = await import("node:fs/promises");
  const read = async path => readFile(new URL("../" + path, import.meta.url), "utf8");
  const messages = await read("src/app/api/class-chats/[subjectId]/messages/route.ts");
  const discard = await read("src/app/api/class-chats/[subjectId]/attachments/discard/route.ts");
  const download = await read("src/app/api/class-chats/[subjectId]/messages/[messageId]/attachment/route.ts");

  for (const [name, source] of [
    ["messages", messages], ["attachment discard", discard], ["attachment download", download]
  ]) {
    assert.ok(source.includes("withSchoolPrincipalContextTransaction"), name);
    assert.ok(source.includes("sessionVersion: access.user.sessionVersion"), name);
    for (const model of ["classChatMessage", "classChatReadReceipt"]) {
      assert.equal(source.includes("prisma." + model + "."), false,
        name + " must not bypass the authenticated tenant transaction for " + model + ".");
    }
  }

  assert.ok(messages.includes("transaction.classChatMessage.findMany"));
  assert.ok(messages.includes("transaction.classChatMessage.create"));
  assert.ok(messages.includes("transaction.classChatReadReceipt.upsert"));
  assert.ok(discard.includes("transaction.classChatMessage.findFirst"));
  assert.ok(download.includes("transaction.classChatMessage.findFirst"));
});
