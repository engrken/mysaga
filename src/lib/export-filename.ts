function safeExportFilenamePart(value: string, fallback: string): string {
  const sanitized = String(value ?? "")
    .normalize("NFKC")
    .replace(/[<>:"\/\\|?*\u0000-\u001F]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/g, "");
  return sanitized || fallback;
}

export function classExportFilenameBase(schoolShortName: string, courseCode: string): string {
  return safeExportFilenamePart(schoolShortName, "SCHOOL") + " - " + safeExportFilenamePart(courseCode, "COURSE");
}

export function classExportFilename(schoolShortName: string, courseCode: string, extension: "xlsx" | "pdf"): string {
  return classExportFilenameBase(schoolShortName, courseCode) + "." + extension;
}
