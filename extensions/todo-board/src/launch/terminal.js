// Hands a task to an agent in one of the project's terminals. `muxy` is passed
// in.

import { make_folders } from "../skill.js";
import { command_for, instruction } from "./config.js";

const FOLDER = ".todo-board";
const TRIES = 10;
const TRY_MS = 300;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Writes the task files where new terminals open: the current project or
 * worktree, which is what calls that name no project work on.
 */
async function write_files(muxy, slot, { prompt, json }) {
  await make_folders(muxy, FOLDER);
  const present = await muxy.files.list(FOLDER);
  if (!present.some((entry) => entry.name === ".gitignore")) await muxy.files.write(`${FOLDER}/.gitignore`, "*\n");
  const paths = { task: `${FOLDER}/task-${slot}.md`, json: `${FOLDER}/task-${slot}.json`, slot };
  await muxy.files.write(paths.task, prompt);
  await muxy.files.write(paths.json, json);
  return paths;
}

/**
 * Whether the terminal of a tab can be typed into. An agent asking something
 * would take Enter for a yes. Muxy tells only the busiest agent of a worktree,
 * so all of them have to be idle.
 */
export async function is_ready(muxy, tab) {
  const pane = (await muxy.panes.list()).find((candidate) => candidate.tabID === tab);
  if (!pane) return true;
  const agent = (await muxy.agents.list()).find((candidate) => candidate.worktreeID === pane.worktreeID);
  return !agent || agent.status === "idle";
}

/** Types `text` and Enter into the terminal of a tab, bringing it on screen first. */
async function type_into(muxy, tab, text, pause) {
  const pane = (await muxy.panes.list()).find((candidate) => candidate.tabID === tab);
  if (!pane) return false;
  await muxy.panes.focus(pane.id);
  for (let tries = 1; ; tries += 1) {
    try {
      await muxy.panes.send(pane.id, text);
      break;
    } catch (error) {
      // Nothing was typed yet: the terminal is still coming on screen.
      if (tries >= TRIES || !String(error?.message ?? error).includes("not ready")) throw error;
      await pause(TRY_MS);
    }
  }
  // Agents take Enter that comes along with text for a line break in a paste.
  await pause(TRY_MS);
  await muxy.panes.send(pane.id, "\r");
  return true;
}

/**
 * Starts the agent on a task, in a new terminal or in the shared one `tab`.
 * Resolves to its tab's id.
 */
export async function start_task(muxy, { config, slot, tab, texts }, pause = wait) {
  const paths = await write_files(muxy, slot, texts);
  if (tab !== null && (await type_into(muxy, tab, instruction(paths.task), pause))) return tab;
  return muxy.tabs.open({ kind: "terminal", command: command_for(config, paths) });
}
