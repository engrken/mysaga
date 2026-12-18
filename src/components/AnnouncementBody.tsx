import React from "react";

function safeHref(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function inline(value: string, keyPrefix: string): React.ReactNode[] {
  const pattern = /(\[[^\]]+\]\(https?:\/\/[^\s)]+\)|\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g;
  const nodes: React.ReactNode[] = [];
  let last = 0;
  let index = 0;
  for (const match of value.matchAll(pattern)) {
    const token = match[0];
    const start = match.index ?? 0;
    if (start > last) nodes.push(value.slice(last, start));
    if (token.startsWith("[")) {
      const split = token.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/);
      const href = split ? safeHref(split[2]) : null;
      nodes.push(href ? <a key={keyPrefix + index} href={href} target="_blank" rel="noopener noreferrer">{split?.[1]}</a> : token);
    } else if (token.startsWith("**")) {
      nodes.push(<strong key={keyPrefix + index}>{token.slice(2, -2)}</strong>);
    } else if (token.startsWith("*")) {
      nodes.push(<em key={keyPrefix + index}>{token.slice(1, -1)}</em>);
    } else {
      nodes.push(<code key={keyPrefix + index}>{token.slice(1, -1)}</code>);
    }
    last = start + token.length;
    index += 1;
  }
  if (last < value.length) nodes.push(value.slice(last));
  return nodes;
}

export default function AnnouncementBody({ body }: { body: string }) {
  const lines = body.replace(/\r\n?/g, "\n").split("\n");
  const blocks: React.ReactNode[] = [];
  let list: string[] = [];
  const flushList = () => {
    if (!list.length) return;
    blocks.push(<ul key={"list-" + blocks.length}>{list.map((item, index) => <li key={index}>{inline(item, "li-" + blocks.length + "-" + index)}</li>)}</ul>);
    list = [];
  };
  lines.forEach((line, index) => {
    const trimmed = line.trim();
    const bullet = trimmed.match(/^[-*]\s+(.+)$/);
    if (bullet) { list.push(bullet[1]); return; }
    flushList();
    const heading = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (heading) {
      const children = inline(heading[2], "heading-" + index);
      const level = heading[1].length;
      blocks.push(level === 1 ? <h3 key={index}>{children}</h3> : level === 2 ? <h4 key={index}>{children}</h4> : <h5 key={index}>{children}</h5>);
    } else if (trimmed.startsWith("> ")) {
      blocks.push(<blockquote key={index}>{inline(trimmed.slice(2), "quote-" + index)}</blockquote>);
    } else if (trimmed) {
      blocks.push(<p key={index}>{inline(trimmed, "p-" + index)}</p>);
    } else {
      blocks.push(<div key={index} aria-hidden="true" className="announcement-markdown-spacer"/>);
    }
  });
  flushList();
  return <div className="announcement-markdown">{blocks}</div>;
}
