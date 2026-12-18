import type { ReactNode } from "react";

function inlineMarkdown(value: string): ReactNode[] {
  const pattern = /\*\*([^*]+)\*\*|\*([^*]+)\*|\x60([^\x60]+)\x60|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g;
  const output: ReactNode[] = [];
  let cursor = 0;
  let index = 0;
  for (const match of value.matchAll(pattern)) {
    const start = match.index ?? 0;
    if (start > cursor) output.push(value.slice(cursor, start));
    if (match[1]) output.push(<strong key={index++}>{match[1]}</strong>);
    else if (match[2]) output.push(<em key={index++}>{match[2]}</em>);
    else if (match[3]) output.push(<code key={index++}>{match[3]}</code>);
    else if (match[4] && match[5]) output.push(
      <a key={index++} href={match[5]} target="_blank" rel="noopener noreferrer">{match[4]}</a>
    );
    cursor = start + match[0].length;
  }
  if (cursor < value.length) output.push(value.slice(cursor));
  return output;
}

/** Render a deliberately small, safe Markdown subset without injecting HTML. */
export function AnnouncementMarkdown({ value }: { value: string }) {
  const lines = value.replace(/\r\n?/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let index = 0;
  let blockKey = 0;

  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) { index++; continue; }

    if (line.trim().startsWith("```")) {
      index++;
      const code: string[] = [];
      while (index < lines.length && !lines[index].trim().startsWith("```")) code.push(lines[index++]);
      if (index < lines.length) index++;
      blocks.push(<pre key={blockKey++}><code>{code.join("\n")}</code></pre>);
      continue;
    }

    const heading = /^(#{1,3})\s+(.+)$/.exec(line);
    if (heading) {
      const content = inlineMarkdown(heading[2]);
      const key = blockKey++;
      if (heading[1].length === 1) blocks.push(<h2 key={key}>{content}</h2>);
      else if (heading[1].length === 2) blocks.push(<h3 key={key}>{content}</h3>);
      else blocks.push(<h4 key={key}>{content}</h4>);
      index++;
      continue;
    }

    if (/^>\s?/.test(line)) {
      const quote: string[] = [];
      while (index < lines.length && /^>\s?/.test(lines[index])) quote.push(lines[index++].replace(/^>\s?/, ""));
      blocks.push(<blockquote key={blockKey++}>{quote.map((part, i) => <p key={i}>{inlineMarkdown(part)}</p>)}</blockquote>);
      continue;
    }

    if (/^[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (index < lines.length && /^[-*]\s+/.test(lines[index])) items.push(lines[index++].replace(/^[-*]\s+/, ""));
      blocks.push(<ul key={blockKey++}>{items.map((item, i) => <li key={i}>{inlineMarkdown(item)}</li>)}</ul>);
      continue;
    }

    if (/^\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (index < lines.length && /^\d+\.\s+/.test(lines[index])) items.push(lines[index++].replace(/^\d+\.\s+/, ""));
      blocks.push(<ol key={blockKey++}>{items.map((item, i) => <li key={i}>{inlineMarkdown(item)}</li>)}</ol>);
      continue;
    }

    const paragraph = [line];
    index++;
    while (index < lines.length && lines[index].trim() &&
      !/^(#{1,3})\s+/.test(lines[index]) && !/^>\s?/.test(lines[index]) &&
      !/^[-*]\s+/.test(lines[index]) && !/^\d+\.\s+/.test(lines[index]) &&
      !lines[index].trim().startsWith("```")) {
      paragraph.push(lines[index++]);
    }
    blocks.push(<p key={blockKey++}>{inlineMarkdown(paragraph.join("\n"))}</p>);
  }

  return <div className="announcement-markdown">{blocks}</div>;
}
