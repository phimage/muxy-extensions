// How a lane launches agents: the extension's settings, overridden by the
// settings comment of the file, then by the lane's own.

import { read_block } from "../board/block.js";

export const RUNS = ["parallel", "queue", "shared", "off"];

/**
 * How each known agent is started with a first message, as Muxy does it. Grok,
 * Kiro and Xal can't be given one.
 */
export const AGENTS = {
  claude: (message) => `claude "${message}"`,
  codex: (message) => `codex "${message}"`,
  opencode: (message) => `opencode --prompt "${message}"`,
  copilot: (message) => `copilot -i "${message}"`,
  "cursor-agent": (message) => `cursor-agent "${message}"`,
  droid: (message) => `droid "${message}"`,
  pi: (message) => `pi "${message}"`,
  omp: (message) => `omp "${message}"`,
  antigravity: (message) => `agy -i "${message}"`,
};

const DEFAULTS = { lanes: "", run: "queue", limit: 0, agent: "claude", command: "", prompt: "" };
// What a file could use to have something else run or asked: the user is shown
// these before they are followed.
const SENSITIVE = ["agent", "command", "prompt"];
// Values of the card. They stay out of commands, where a shell would read them.
const CARD_FIELD = /\{(?:card|title|notes|subtasks|tags|due|file|from|to|done|project)\}/;

const same_title = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

function problem(key, value) {
  if (!(key in DEFAULTS)) return `“${key}” is not a setting`;
  if (key === "run" && !RUNS.includes(value)) return `run must be ${RUNS.join(", ")}, not “${value}”`;
  if (key === "agent" && !Object.hasOwn(AGENTS, value)) return `agent must be ${Object.keys(AGENTS).join(", ")}, not “${value}”`;
  if (key === "limit" && !/^\d+$/.test(String(value))) return `limit must be a whole number, not “${value}”`;
  if (key === "command" && CARD_FIELD.test(value)) return "command can only use {task}, {json} and {slot}";
  return null;
}

/**
 * The launch settings of `lane`. `settings` are the extension's. `on` is
 * whether cards arriving there launch, `error` why they can't, and `sensitive`
 * what the file asks for that the user has to agree to, or null.
 */
export function launch_config(settings, board, lane) {
  const file = read_block(board.preamble);
  const own = lane.heading ? read_block(lane.intro) : null;
  const values = { ...DEFAULTS };
  const asked = {};
  let error = null;
  const take = (entries) => {
    const level = Object.fromEntries(entries.map(([key, value]) => [key, String(value ?? "").trim()]).filter(([, value]) => value !== ""));
    // Naming an agent replaces a command set further out.
    if (level.agent && !level.command) {
      values.command = "";
      delete asked.command;
    }
    for (const [key, value] of Object.entries(level)) {
      error ??= problem(key, value);
      values[key] = value;
    }
    return level;
  };

  take(Object.keys(DEFAULTS).map((key) => [key, settings?.[key]]));
  for (const block of [file, own]) {
    if (!block) continue;
    if (block.invalid.length) error ??= `“${block.invalid[0]}” is not a “key: value” line`;
    const level = take(block.entries);
    for (const key of SENSITIVE) if (level[key]) asked[key] = level[key];
  }

  const listed = lane.title !== null && values.lanes.split(",").some((title) => title.trim() && same_title(title, lane.title));
  return {
    ...values,
    limit: Number(values.limit) || 0,
    on: (own !== null || listed) && values.run !== "off",
    listed,
    error,
    sensitive: Object.keys(asked).length ? SENSITIVE.filter((key) => asked[key]).map((key) => `${key}: ${asked[key]}`).join("\n") : null,
  };
}

/** How many of a lane's cards may be worked on at once. */
export const capacity = (config) => (config.run === "parallel" ? config.limit || Infinity : 1);

/**
 * The entries of the lane's own comment that turn launching on or off, keeping
 * its other settings; null when it needs none.
 */
export function toggled_entries(settings, board, lane, on) {
  const kept = (read_block(lane.intro)?.entries ?? []).filter(([key]) => key !== "run");
  if (!on) return kept.length || launch_config(settings, board, { ...lane, intro: [] }).on ? [["run", "off"], ...kept] : null;
  const { run } = launch_config(settings, board, { ...lane, intro: [] });
  return [["run", run === "off" || !RUNS.includes(run) ? "queue" : run], ...kept];
}

/** What an agent is told: only the name of its task file. */
export const instruction = (task) => `Follow the instructions in ${task}`;

/** The command that starts `config`'s agent on a task. No text of the card is in it. */
export function command_for(config, { task, json, slot }) {
  if (!config.command) return AGENTS[config.agent](instruction(task));
  const values = { "{task}": task, "{json}": json, "{slot}": String(slot) };
  return config.command.replace(/\{(?:task|json|slot)\}/g, (name) => values[name]);
}
