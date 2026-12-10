import { Node, mergeAttributes } from "@tiptap/core";

function safeImageSource(value: string) {
  const src = value.trim();
  if (/^\/(?!\/)/.test(src)) return true;
  try {
    return new URL(src).protocol === "https:";
  } catch {
    return false;
  }
}

export const ContentImage = Node.create({
  name: "contentImage",
  inline: true,
  group: "inline",
  draggable: true,
  atom: true,
  addAttributes() {
    return {
      src: { default: null },
      alt: { default: "" },
      width: {
        default: "100%",
        parseHTML: element => {
          const image = element as HTMLElement;
          const value = image.getAttribute("data-width") ?? image.getAttribute("width") ?? "100%";
          return ["25%", "50%", "75%", "100%"].includes(value) ? value : "100%";
        }
      },
      align: {
        default: "center",
        parseHTML: element => {
          const value = (element as HTMLElement).getAttribute("data-align") ?? "center";
          return ["left", "center", "right"].includes(value) ? value : "center";
        }
      }
    };
  },
  parseHTML() {
    return [{
      tag: "img[src]",
      getAttrs: element => {
        const src = (element as HTMLElement).getAttribute("src") ?? "";
        if (!safeImageSource(src)) return false;
        return {
          src,
          alt: (element as HTMLElement).getAttribute("alt") ?? "",
          width: (element as HTMLElement).getAttribute("data-width") ?? (element as HTMLElement).getAttribute("width") ?? "100%",
          align: (element as HTMLElement).getAttribute("data-align") ?? "center"
        };
      }
    }];
  },
  renderHTML({ HTMLAttributes, node }) {
    const width = ["25%", "50%", "75%", "100%"].includes(node.attrs.width) ? node.attrs.width : "100%";
    const align = ["left", "center", "right"].includes(node.attrs.align) ? node.attrs.align : "center";
    return ["img", mergeAttributes(HTMLAttributes, {
      class: "saga-content-image",
      "data-width": width,
      "data-align": align
    })];
  }
});

export const ContentCallout = Node.create({
  name: "contentCallout",
  group: "block",
  content: "block+",
  defining: true,
  isolating: true,
  addAttributes() {
    return {
      tone: {
        default: "info",
        parseHTML: element => {
          const classes = (element as HTMLElement).classList;
          return classes.contains("saga-callout-warning") ? "warning"
            : classes.contains("saga-callout-tip") ? "tip" : "info";
        },
        renderHTML: () => ({})
      }
    };
  },
  parseHTML() {
    return [{ tag: "div.saga-content-callout" }];
  },
  renderHTML({ HTMLAttributes, node }) {
    const tone = ["info", "tip", "warning"].includes(node.attrs.tone) ? node.attrs.tone : "info";
    return ["div", mergeAttributes(HTMLAttributes, {
      class: "saga-content-callout saga-callout-" + tone
    }), 0];
  }
});

export const ContentTable = Node.create({
  name: "contentTable",
  group: "block",
  content: "contentTableRow+",
  isolating: true,
  parseHTML() {
    return [{ tag: "table.saga-content-table" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes(HTMLAttributes, { class: "saga-content-table-wrap" }),
      ["table", { class: "saga-content-table" }, ["tbody", 0]]];
  }
});

export const ContentTableRow = Node.create({
  name: "contentTableRow",
  content: "contentTableCell+",
  parseHTML() {
    return [{ tag: "tr" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["tr", HTMLAttributes, 0];
  }
});

export const ContentTableCell = Node.create({
  name: "contentTableCell",
  content: "block+",
  isolating: true,
  addAttributes() {
    return {
      isHeader: {
        default: false,
        parseHTML: element => (element as HTMLElement).tagName.toLowerCase() === "th",
        renderHTML: () => ({})
      }
    };
  },
  parseHTML() {
    return [{ tag: "th" }, { tag: "td" }];
  },
  renderHTML({ HTMLAttributes, node }) {
    const isHeader = Boolean(node.attrs.isHeader);
    return [isHeader ? "th" : "td", mergeAttributes(HTMLAttributes, isHeader ? { scope: "col" } : {}), 0];
  }
});

export const ContentColumns = Node.create({
  name: "contentColumns",
  group: "block",
  content: "contentColumn contentColumn",
  defining: true,
  isolating: true,
  parseHTML() {
    return [{ tag: "div.saga-content-columns" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes(HTMLAttributes, { class: "saga-content-columns" }), 0];
  }
});

export const ContentColumn = Node.create({
  name: "contentColumn",
  content: "block+",
  defining: true,
  parseHTML() {
    return [{ tag: "div.saga-content-column" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes(HTMLAttributes, { class: "saga-content-column" }), 0];
  }
});
