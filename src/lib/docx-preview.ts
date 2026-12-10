const WORD_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const REL_NS = "http://schemas.openxmlformats.org/package/2006/relationships";

function elementChildren(node: Element) {
  return Array.from(node.children);
}

function wordValue(element: Element, name: string) {
  return element.getAttributeNS(WORD_NS, name) ?? element.getAttribute("w:" + name) ?? element.getAttribute(name);
}

function escapeHtml(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

async function readZipEntry(buffer: ArrayBuffer, wantedPath: string) {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const decoder = new TextDecoder();
  let endRecord = -1;
  for (let offset = Math.max(0, bytes.length - 65_557); offset <= bytes.length - 22; offset++) {
    if (view.getUint32(offset, true) === 0x06054b50) endRecord = offset;
  }
  if (endRecord < 0) throw new Error("The Word file is not a valid DOCX archive.");
  const entries = view.getUint16(endRecord + 10, true);
  let cursor = view.getUint32(endRecord + 16, true);
  for (let index = 0; index < entries; index++) {
    if (cursor + 46 > bytes.length || view.getUint32(cursor, true) !== 0x02014b50) break;
    const method = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const commentLength = view.getUint16(cursor + 32, true);
    const localOffset = view.getUint32(cursor + 42, true);
    const name = decoder.decode(bytes.slice(cursor + 46, cursor + 46 + nameLength));
    if (name === wantedPath) {
      if (localOffset + 30 > bytes.length || view.getUint32(localOffset, true) !== 0x04034b50) {
        throw new Error("The Word document contains an invalid file entry.");
      }
      const localNameLength = view.getUint16(localOffset + 26, true);
      const localExtraLength = view.getUint16(localOffset + 28, true);
      const dataStart = localOffset + 30 + localNameLength + localExtraLength;
      const compressed = bytes.slice(dataStart, dataStart + compressedSize);
      if (method === 0) return decoder.decode(compressed);
      if (method !== 8 || typeof DecompressionStream === "undefined") {
        throw new Error("This browser cannot decompress this Word document.");
      }
      const arrayBuffer = compressed.buffer.slice(compressed.byteOffset, compressed.byteOffset + compressed.byteLength) as ArrayBuffer;
      const stream = new Blob([arrayBuffer]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
      return new Response(stream).text();
    }
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  throw new Error("The Word document does not contain readable document content.");
}

function parseXml(source: string) {
  const xml = new DOMParser().parseFromString(source, "application/xml");
  if (xml.getElementsByTagName("parsererror").length) throw new Error("The Word document contains invalid XML.");
  return xml;
}

function relationshipTargets(source: string | null) {
  const targets = new Map<string, string>();
  if (!source) return targets;
  const xml = parseXml(source);
  for (const relation of Array.from(xml.getElementsByTagNameNS(REL_NS, "Relationship"))) {
    const id = relation.getAttribute("Id");
    const target = relation.getAttribute("Target") ?? "";
    if (!id || relation.getAttribute("TargetMode") !== "External") continue;
    try {
      const url = new URL(target);
      if (url.protocol === "https:") targets.set(id, url.toString());
    } catch {
      // Ignore non-absolute or unsafe relationships.
    }
  }
  return targets;
}

function renderRun(run: Element) {
  const properties = elementChildren(run).find(child => child.localName === "rPr");
  const enabled = (name: string) => {
    const item = properties && elementChildren(properties).find(child => child.localName === name);
    return Boolean(item && wordValue(item, "val") !== "0" && wordValue(item, "val") !== "false");
  };
  let html = "";
  for (const child of elementChildren(run)) {
    if (child.localName === "t" || child.localName === "delText") html += escapeHtml(child.textContent ?? "");
    else if (child.localName === "tab") html += "&#160;&#160;&#160;";
    else if (child.localName === "br" || child.localName === "cr") html += "<br>";
    else if (child.localName === "drawing" || child.localName === "pict") html += "<span>[Embedded image]</span>";
  }
  if (enabled("b")) html = "<strong>" + html + "</strong>";
  if (enabled("i")) html = "<em>" + html + "</em>";
  const underline = properties && elementChildren(properties).find(child => child.localName === "u");
  if (underline && wordValue(underline, "val") !== "none") html = "<u>" + html + "</u>";
  if (enabled("strike") || enabled("dstrike")) html = "<del>" + html + "</del>";
  return html;
}

function renderInline(element: Element, relationships: Map<string, string>): string {
  return elementChildren(element).map(child => {
    if (child.localName === "r") return renderRun(child);
    if (child.localName === "hyperlink") {
      const id = child.getAttributeNS(WORD_NS, "id") ?? child.getAttribute("r:id") ?? "";
      const text = renderInline(child, relationships);
      const href = relationships.get(id);
      return href ? '<a href="' + escapeHtml(href) + '" target="_blank" rel="noopener noreferrer">' + text + "</a>" : text;
    }
    if (child.localName === "sdtContent" || child.localName === "smartTag" || child.localName === "customXml" || child.localName === "fldSimple") {
      return renderInline(child, relationships);
    }
    return "";
  }).join("");
}

function renderParagraph(paragraph: Element, relationships: Map<string, string>) {
  const properties = elementChildren(paragraph).find(child => child.localName === "pPr");
  const style = properties && elementChildren(properties).find(child => child.localName === "pStyle");
  const styleName = style ? (wordValue(style, "val") ?? "").toLowerCase() : "";
  const content = renderInline(paragraph, relationships) || "&#160;";
  const heading = styleName.match(/^heading([1-6])$/);
  const list = properties && elementChildren(properties).some(child => child.localName === "numPr");
  if (heading) return "<h" + heading[1] + ">" + content + "</h" + heading[1] + ">";
  if (styleName === "title") return "<h1>" + content + "</h1>";
  if (styleName === "subtitle") return "<h2>" + content + "</h2>";
  return "<p>" + (list ? "• " : "") + content + "</p>";
}

function renderTable(table: Element, relationships: Map<string, string>): string {
  const rows: string = elementChildren(table).filter(child => child.localName === "tr").map(row => {
    const cells: string = elementChildren(row).filter(child => child.localName === "tc").map(cell => {
      const blocks: string = elementChildren(cell).map(child => {
        if (child.localName === "p") return renderParagraph(child, relationships);
        if (child.localName === "tbl") return renderTable(child, relationships);
        return "";
      }).join("");
      return "<td>" + blocks + "</td>";
    }).join("");
    return "<tr>" + cells + "</tr>";
  }).join("");
  return '<table><tbody>' + rows + "</tbody></table>";
}

export async function renderDocxPreview(buffer: ArrayBuffer) {
  const [documentXml, relationshipsXml] = await Promise.all([
    readZipEntry(buffer, "word/document.xml"),
    readZipEntry(buffer, "word/_rels/document.xml.rels").catch(() => null)
  ]);
  const xml = parseXml(documentXml);
  const body = xml.getElementsByTagNameNS(WORD_NS, "body")[0];
  if (!body) throw new Error("The Word document has no readable body.");
  const relationships = relationshipTargets(relationshipsXml);
  const content = elementChildren(body).map(block => {
    if (block.localName === "p") return renderParagraph(block, relationships);
    if (block.localName === "tbl") return renderTable(block, relationships);
    return "";
  }).join("");
  return content || "<p>This Word document contains no previewable text.</p>";
}
