// The `<!-- todo-board … -->` comment that sets how a lane, or the whole file,
// launches agents. It is read from lines the board keeps as they are.

import { closes_fence, open_fence } from "./line.js";

const OPEN = /^ {0,3}<!--[ \t]*todo-board(?=[ \t]|$|-->)/;

/**
 * The first settings comment in `lines`, as `{ start, count, entries, invalid }`:
 * its place, its `[key, value]` pairs, and the lines that aren't any. Null
 * without one, or when it isn't closed.
 */
export function read_block(lines) {
  let fence = null;
  for (let start = 0; start < lines.length; start += 1) {
    const { text } = lines[start];
    if (fence) {
      if (closes_fence(fence, text)) fence = null;
      continue;
    }
    fence = open_fence(text);
    const open = OPEN.exec(text);
    if (!open) continue;
    const end = lines.findIndex((line, i) => i >= start && line.text.includes("-->"));
    if (end === -1) return null;
    const inside = lines
      .slice(start, end + 1)
      .map((line) => line.text)
      .join("\n")
      .slice(open[0].length)
      .split("-->")[0];
    const entries = [];
    const invalid = [];
    for (const line of inside.split("\n").map((part) => part.trim())) {
      const pair = /^([a-z]+)[ \t]*:[ \t]*(.*)$/i.exec(line);
      if (pair) entries.push([pair[1].toLowerCase(), pair[2]]);
      else if (line) invalid.push(line);
    }
    return { start, count: end - start + 1, entries, invalid };
  }
  return null;
}

/** The comment's lines for `entries`. */
export function block_lines(entries) {
  return ["<!-- todo-board", ...entries.map(([key, value]) => `${key}: ${value}`), "-->"];
}
