import assert from "node:assert/strict";
import test from "node:test";
import { validExternalStorageLink } from "../src/lib/drive-link.ts";

test("Resource material links accept HTTPS URLs from supported storage providers", () => {
  const supported = [
    "https://drive.google.com/file/d/FILE_ID/view",
    "https://docs.google.com/document/d/DOCUMENT_ID/edit",
    "https://onedrive.live.com/?cid=123",
    "https://1drv.ms/u/s!example",
    "https://tenant.sharepoint.com/:b:/s/course/EXAMPLE",
    "https://www.dropbox.com/s/example/resource.pdf?dl=0",
    "https://dl.dropboxusercontent.com/s/example/resource.pdf",
    "https://app.box.com/s/example",
    "https://mega.nz/file/example",
    "https://www.mediafire.com/file/example/resource.pdf",
    "https://my.pcloud.com/publink/show?code=example",
    "https://www.icloud.com/iclouddrive/example",
    "https://wetransfer.com/downloads/example"
  ];
  for (const url of supported) {
    assert.equal(validExternalStorageLink(url), true, url);
  }
});

test("Resource material links reject insecure, credentialed, port-qualified, and lookalike hosts", () => {
  const rejected = [
    "http://drive.google.com/file/d/FILE_ID/view",
    "ftp://dropbox.com/resource.pdf",
    "https://user:password@dropbox.com/resource.pdf",
    "https://dropbox.com:8443/resource.pdf",
    "https://dropbox.com.attacker.example/resource.pdf",
    "https://onedrive.live.com.attacker.example/resource.pdf",
    "javascript:alert(1)",
    "data:text/html,hello",
    "https://example.com/resource.pdf"
  ];
  for (const url of rejected) {
    assert.equal(validExternalStorageLink(url), false, url);
  }
});
