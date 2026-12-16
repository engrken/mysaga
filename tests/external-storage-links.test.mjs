import assert from "node:assert/strict";
import test from "node:test";
import { containsExternalStorageLink, validExternalStorageLink } from "../src/lib/drive-link.ts";
import { sanitizeLessonHtml } from "../src/lib/class-activities.ts";
import { getGoogleDrivePreviewUrl } from "../src/lib/drive-preview.ts";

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


test("activity instruction detector identifies supported provider-managed links only", () => {
  assert.equal(
    containsExternalStorageLink('<p><a href="https://drive.google.com/drive/folders/FOLDER_ID">Folder</a></p>'),
    true
  );
  assert.equal(
    containsExternalStorageLink('<p><a href="https://example.com/file.pdf">External site</a></p>'),
    false
  );
  assert.equal(
    containsExternalStorageLink('<p><a href="/api/activities/materials/download?attachmentId=123">SAGA file</a></p>'),
    false
  );
  assert.equal(
    containsExternalStorageLink('<p><a href="javascript:alert(1)">Unsafe link</a></p>'),
    false
  );
  assert.equal(containsExternalStorageLink(null), false);
  assert.equal(containsExternalStorageLink(undefined), false);
});

test("teacher-shared Google Drive folder links remain safe external links in activity instructions", () => {
  const folderUrl = "https://drive.google.com/drive/folders/FOLDER_ID?usp=sharing";
  assert.equal(validExternalStorageLink(folderUrl), true);

  const sanitized = sanitizeLessonHtml(
    '<p>Open the <a href="' + folderUrl + '">shared activity folder</a>.</p>'
  );
  assert.match(sanitized, /href="https:\/\/drive\.google\.com\/drive\/folders\/FOLDER_ID\?usp=sharing"/);
  assert.match(sanitized, /target="_blank"/);
  assert.match(sanitized, /rel="noopener noreferrer"/);
  assert.doesNotMatch(sanitized, /<script|javascript:/i);
  assert.equal(containsExternalStorageLink(sanitized), true);
});

test("supported Google Drive files and Google Docs documents resolve to preview URLs", () => {
  assert.equal(
    getGoogleDrivePreviewUrl("https://drive.google.com/file/d/FILE_ID/view?usp=sharing"),
    "https://drive.google.com/file/d/FILE_ID/preview"
  );
  assert.equal(
    getGoogleDrivePreviewUrl("https://drive.google.com/drive/u/0/file/d/ANOTHER_FILE_ID/view"),
    "https://drive.google.com/file/d/ANOTHER_FILE_ID/preview"
  );
  assert.equal(
    getGoogleDrivePreviewUrl("https://docs.google.com/document/d/DOCUMENT_ID/edit"),
    "https://drive.google.com/file/d/DOCUMENT_ID/preview"
  );
  assert.equal(
    getGoogleDrivePreviewUrl("https://drive.google.com/open?id=QUERY_FILE_ID"),
    "https://drive.google.com/file/d/QUERY_FILE_ID/preview"
  );
});

test("folder shares, lookalike hosts and unsafe Google Drive URLs are never file previews", () => {
  const nonFileLinks = [
    "https://drive.google.com/drive/folders/FOLDER_ID?usp=sharing",
    "https://drive.google.com/drive/u/0/folders/ANOTHER_FOLDER_ID",
    "https://drive.google.com.attacker.example/file/d/FILE_ID/view",
    "https://www.dropbox.com/s/example/resource.pdf",
    "http://drive.google.com/file/d/FILE_ID/view",
    "https://drive.google.com:8443/file/d/FILE_ID/view",
    "https://user:password@drive.google.com/file/d/FILE_ID/view",
    "https://drive.google.com/open?id=invalid/id"
  ];
  for (const url of nonFileLinks) {
    assert.equal(getGoogleDrivePreviewUrl(url), "", url);
  }
  assert.equal(getGoogleDrivePreviewUrl(null), "");
  assert.equal(getGoogleDrivePreviewUrl("not a URL"), "");
});
