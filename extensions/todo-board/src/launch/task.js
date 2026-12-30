// What an agent is given about a card: a prompt, and the same as JSON. Both go
// to files, so that no text of the card reaches a command line.

import { read_meta } from "../board/meta.js";
import { done_lane, is_done, notes, subtasks } from "../board/parse.js";

const DEFAULT_PROMPT = `Work on this card of the task board {file}:

{card}

It is in the “{to}” lane.`;
const FINISH = "When it is finished, tick it and move it, with the lines indented under it, to the top of the “{done}” lane of that file.";
const FINISH_WITHOUT_LANE = "When it is finished, tick it in that file.";

const plain = (text) => read_meta(text).spans.map((span) => span.text).join("");

/** The card's details as `{ prompt, json }`. `project` is `{ name, path }`. */
export function render_task({ board, card, from, to, path, project, prompt }) {
  const { tags, due } = read_meta(card.text);
  const tasks = subtasks(card);
  const done = done_lane(board)?.title ?? null;
  const root = project.path.replace(/[\\/]+$/, "");
  const file = `${root}${root.includes("\\") ? "\\" : "/"}${root.includes("\\") ? path.replaceAll("/", "\\") : path}`;
  const markdown = [card.first, ...card.body].map((line) => line.text).join("\n").trimEnd();
  const values = {
    card: markdown,
    title: plain(card.text),
    notes: notes(card),
    subtasks: tasks.map((task) => `- [${task.done ? "x" : " "}] ${task.text}`).join("\n"),
    tags: tags.map((tag) => `#${tag}`).join(" "),
    due: due ?? "",
    file,
    from: from ?? "",
    to: to ?? "",
    done: done ?? "",
    project: project.path,
  };
  const template = prompt || `${DEFAULT_PROMPT} ${done === null ? FINISH_WITHOUT_LANE : FINISH}`;
  // One pass: a card that says “{notes}” keeps saying so.
  const text = template.replace(/\{(\w+)\}/g, (found, name) => (Object.hasOwn(values, name) ? values[name] : found));
  const json = {
    card: { title: values.title, text: card.text.trim(), done: is_done(card), tags, due, notes: values.notes, subtasks: tasks, markdown },
    file,
    from: from ?? null,
    to: to ?? null,
    done_lane: done,
    project: { name: project.name, path: project.path },
  };
  return { prompt: `${text}\n`, json: `${JSON.stringify(json, null, 2)}\n` };
}
