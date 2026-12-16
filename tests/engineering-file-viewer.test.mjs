import assert from "node:assert/strict";
import test from "node:test";
import { resolveEngineeringFileExperience } from "../src/lib/engineering-file-viewer.ts";

const managedTeacher = {
  tenantPreviewEnabled: true,
  role: "TEACHER",
  storageProvider: "CLOUDFLARE_R2"
};

test("DWG and DXF are recognized only with explicit matching MIME types", () => {
  const dwg = resolveEngineeringFileExperience({
    ...managedTeacher,
    fileName: "plant-layout.DWG",
    mimeType: "application/acad"
  });
  const dxf = resolveEngineeringFileExperience({
    ...managedTeacher,
    fileName: "board-outline.dxf",
    mimeType: "application/dxf; charset=binary"
  });

  assert.equal(dwg.category, "CAD");
  assert.equal(dwg.status, "preview-not-configured");
  assert.equal(dxf.category, "CAD");
  assert.equal(dxf.status, "preview-not-configured");
});

test("the feature is disabled by default, without a tenant flag or authorized viewer role", () => {
  const missingTenantFlag = resolveEngineeringFileExperience({
    fileName: "layout.dwg",
    mimeType: "application/acad",
    role: "TEACHER",
    storageProvider: "CLOUDFLARE_R2"
  });
  const missingRole = resolveEngineeringFileExperience({
    fileName: "layout.dwg",
    mimeType: "application/acad",
    tenantPreviewEnabled: true,
    storageProvider: "CLOUDFLARE_R2"
  });
  const disabledTenant = resolveEngineeringFileExperience({
    ...managedTeacher,
    tenantPreviewEnabled: false,
    fileName: "layout.dwg",
    mimeType: "application/acad"
  });

  assert.equal(missingTenantFlag.status, "disabled");
  assert.equal(missingRole.status, "disabled");
  assert.equal(disabledTenant.status, "disabled");
});

test("unknown or elevated runtime roles fail closed", () => {
  for (const role of ["ADMIN", "REGISTRAR", "UNKNOWN"]) {
    const result = resolveEngineeringFileExperience({
      ...managedTeacher,
      role,
      fileName: "restricted-plan.dwg",
      mimeType: "application/acad"
    });
    assert.equal(result.status, "disabled");
  }
});

test("a student may receive the CAD capability only when the tenant explicitly enables it", () => {
  const result = resolveEngineeringFileExperience({
    tenantPreviewEnabled: true,
    role: "STUDENT",
    storageProvider: "GOOGLE_DRIVE",
    fileName: "floor-plan.dxf",
    mimeType: "application/x-dxf"
  });

  assert.equal(result.category, "CAD");
  assert.equal(result.status, "preview-not-configured");
});

test("mismatched or generic MIME metadata fails closed", () => {
  const mismatched = resolveEngineeringFileExperience({
    ...managedTeacher,
    fileName: "malware.dwg",
    mimeType: "application/pdf"
  });
  const genericBinary = resolveEngineeringFileExperience({
    ...managedTeacher,
    fileName: "drawing.dwg",
    mimeType: "application/octet-stream"
  });

  assert.equal(mismatched.status, "metadata-mismatch");
  assert.equal(genericBinary.status, "metadata-mismatch");
});

test("external links are never submitted to an engineering conversion provider", () => {
  const result = resolveEngineeringFileExperience({
    tenantPreviewEnabled: true,
    role: "TEACHER",
    storageProvider: "EXTERNAL_LINK",
    fileName: "external-layout.dwg",
    mimeType: "application/acad"
  });

  assert.equal(result.status, "external-provider");
});

test("Visio and Packet Tracer have native-file experiences rather than CAD preview claims", () => {
  const visio = resolveEngineeringFileExperience({
    ...managedTeacher,
    fileName: "network.vsdx",
    mimeType: "application/vnd.ms-visio.drawing"
  });
  const packetTracer = resolveEngineeringFileExperience({
    ...managedTeacher,
    fileName: "routing-lab.pka",
    mimeType: "application/vnd.cisco.packettracer.activity"
  });

  assert.equal(visio.category, "VISIO");
  assert.equal(visio.status, "native-download");
  assert.equal(packetTracer.category, "PACKET_TRACER");
  assert.equal(packetTracer.status, "native-download");
  assert.match(packetTracer.message, /Cisco Packet Tracer/);
});

test("unknown formats use an explicit unsupported fallback", () => {
  const result = resolveEngineeringFileExperience({
    ...managedTeacher,
    fileName: "project.unknown",
    mimeType: "application/octet-stream"
  });

  assert.equal(result.category, "OTHER");
  assert.equal(result.status, "unsupported");
});

test("PDF, DOCX, and safe common image formats retain their existing preview path", () => {
  const pdf = resolveEngineeringFileExperience({
    ...managedTeacher,
    fileName: "worksheet.pdf",
    mimeType: "application/pdf"
  });
  const docx = resolveEngineeringFileExperience({
    ...managedTeacher,
    fileName: "schematic-notes.docx",
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  });
  const image = resolveEngineeringFileExperience({
    ...managedTeacher,
    fileName: "topology.png",
    mimeType: "image/png"
  });

  assert.equal(pdf.status, "existing-preview");
  assert.equal(docx.category, "DOCUMENT");
  assert.equal(docx.status, "existing-preview");
  assert.equal(image.status, "existing-preview");
});

test("the resolver is pure metadata logic and does not accept or emit a provider URL or token", () => {
  const source = resolveEngineeringFileExperience({
    ...managedTeacher,
    fileName: "drawing.dwg",
    mimeType: "application/acad"
  });

  assert.deepEqual(Object.keys(source).sort(), ["category", "extension", "message", "status"]);
  assert.equal("url" in source, false);
  assert.equal("token" in source, false);
});
