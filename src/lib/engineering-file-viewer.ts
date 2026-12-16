/**
 * Safe format classification for the SAGA engineering-file viewer.
 *
 * This module performs metadata checks only. It never fetches a provider URL,
 * opens a source file, or grants access to a conversion service.
 */
export type EngineeringViewerRole = "TEACHER" | "STUDENT";
export type EngineeringStorageProvider =
  | "CLOUDFLARE_R2"
  | "GOOGLE_DRIVE"
  | "EXTERNAL_LINK";

export type EngineeringFileCategory =
  | "CAD"
  | "VISIO"
  | "PACKET_TRACER"
  | "PDF"
  | "DOCUMENT"
  | "IMAGE"
  | "OTHER";

export type EngineeringFileStatus =
  | "disabled"
  | "unsupported"
  | "metadata-mismatch"
  | "external-provider"
  | "preview-not-configured"
  | "native-download"
  | "existing-preview";

type FormatDefinition = {
  category: EngineeringFileCategory;
  mimeTypes: readonly string[];
};

const FORMAT_BY_EXTENSION: Readonly<Record<string, FormatDefinition>> = {
  dwg: {
    category: "CAD",
    mimeTypes: [
      "application/acad",
      "application/x-acad",
      "application/autocad_dwg",
      "application/dwg",
      "application/x-dwg",
      "application/vnd.autodesk.autocad.dwg",
      "image/vnd.dwg"
    ]
  },
  dxf: {
    category: "CAD",
    mimeTypes: [
      "application/dxf",
      "application/x-dxf",
      "application/vnd.autodesk.autocad.dxf",
      "image/vnd.dxf"
    ]
  },
  vsd: {
    category: "VISIO",
    mimeTypes: [
      "application/vnd.visio",
      "application/x-visio",
      "application/vnd.ms-visio.drawing"
    ]
  },
  vsdx: {
    category: "VISIO",
    mimeTypes: [
      "application/vnd.ms-visio.drawing",
      "application/vnd.ms-visio.drawing.main+xml",
      "application/vnd.ms-visio.drawing.package"
    ]
  },
  pkt: {
    category: "PACKET_TRACER",
    mimeTypes: ["application/vnd.cisco.packettracer", "application/x-pkt"]
  },
  pka: {
    category: "PACKET_TRACER",
    mimeTypes: ["application/vnd.cisco.packettracer.activity", "application/x-pka"]
  },
  pkz: {
    category: "PACKET_TRACER",
    mimeTypes: ["application/zip", "application/x-zip-compressed"]
  },
  pdf: {
    category: "PDF",
    mimeTypes: ["application/pdf"]
  },
  docx: {
    category: "DOCUMENT",
    mimeTypes: ["application/vnd.openxmlformats-officedocument.wordprocessingml.document"]
  },
  png: { category: "IMAGE", mimeTypes: ["image/png"] },
  jpg: { category: "IMAGE", mimeTypes: ["image/jpeg"] },
  jpeg: { category: "IMAGE", mimeTypes: ["image/jpeg"] },
  gif: { category: "IMAGE", mimeTypes: ["image/gif"] },
  webp: { category: "IMAGE", mimeTypes: ["image/webp"] },
  bmp: { category: "IMAGE", mimeTypes: ["image/bmp"] }
};

function extensionOf(fileName: string): string {
  const baseName = fileName.trim().split(/[\\/]/).pop() ?? "";
  const match = baseName.match(/\.([a-z0-9]{1,10})$/i);
  return match ? match[1].toLowerCase() : "";
}

function normalizeMimeType(mimeType: string): string {
  return mimeType.split(";", 1)[0].trim().toLowerCase();
}

export type EngineeringFileExperience = {
  category: EngineeringFileCategory;
  extension: string;
  status: EngineeringFileStatus;
  message: string;
};

export function resolveEngineeringFileExperience(input: {
  fileName: string;
  mimeType: string;
  storageProvider?: EngineeringStorageProvider;
  tenantPreviewEnabled?: boolean;
  role?: EngineeringViewerRole;
}): EngineeringFileExperience {
  const extension = extensionOf(input.fileName);
  const definition = FORMAT_BY_EXTENSION[extension];

  if (input.tenantPreviewEnabled !== true ||
      (input.role !== "TEACHER" && input.role !== "STUDENT")) {
    return {
      category: definition?.category ?? "OTHER",
      extension,
      status: "disabled",
      message: ""
    };
  }

  if (!definition) {
    return {
      category: "OTHER",
      extension,
      status: "unsupported",
      message: "No in-portal viewer is configured for this file type. Open or download the original file instead."
    };
  }

  const mimeType = normalizeMimeType(input.mimeType);
  if (!definition.mimeTypes.includes(mimeType)) {
    return {
      category: definition.category,
      extension,
      status: "metadata-mismatch",
      message: "The file extension and MIME type do not match. Preview is disabled; ask the uploader to check the file details."
    };
  }

  if (input.storageProvider !== "CLOUDFLARE_R2" && input.storageProvider !== "GOOGLE_DRIVE") {
    return {
      category: definition.category,
      extension,
      status: "external-provider",
      message: "This file is hosted outside SAGA-managed storage. SAGA will not send an external share link to a conversion service."
    };
  }

  if (definition.category === "PDF" || definition.category === "DOCUMENT" || definition.category === "IMAGE") {
    return {
      category: definition.category,
      extension,
      status: "existing-preview",
      message: ""
    };
  }

  if (definition.category === "CAD") {
    return {
      category: definition.category,
      extension,
      status: "preview-not-configured",
      message: "DWG/DXF browser preview is not connected yet. You can still open or download the original file."
    };
  }

  if (definition.category === "VISIO") {
    return {
      category: definition.category,
      extension,
      status: "native-download",
      message: "Visio preview is not configured for this storage path. Open the native file in Microsoft Visio or attach a PDF export."
    };
  }

  return {
    category: definition.category,
    extension,
    status: "native-download",
    message: "Packet Tracer files must be opened in Cisco Packet Tracer. A teacher-provided screenshot or PDF can serve as the in-portal preview."
  };
}
