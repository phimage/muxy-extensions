import assert from "node:assert/strict";
import { test } from "node:test";
import { move_card, remove_card, set_launch } from "../src/board/edit.js";
import { done_lane, parse_board, write_board } from "../src/board/parse.js";
import { AGENTS, command_for, launch_config, toggled_entries } from "../src/launch/config.js";
import { LaunchQueue } from "../src/launch/queue.js";
import { render_task } from "../src/launch/task.js";
import { is_ready, start_task } from "../src/launch/terminal.js";

const FILE = `---
kanban-plugin: board
---
<!-- todo-board
limit: 2
-->

# Plan

## Todo

- [ ] One #web 📅 2026-12-01
  Why it matters.
  - [ ] first
- [ ] Two
- [ ] Three

## Doing
<!-- todo-board
run: parallel
prompt: Do {title}
-->

## Done

- [x] Four
`;

const board = (text = FILE) => parse_board(text);
const lane = (b, title) => b.lanes.find((candidate) => candidate.title === title);
const config = (b, title, settings = {}) => launch_config(settings, b, lane(b, title));

// ---- Config -----------------------------------------------------------------

test("settings comments change nothing in how the file reads", () => {
  for (const text of [FILE, FILE.replaceAll("\n", "\r\n")]) {
    const b = board(text);
    assert.equal(write_board(b), text);
    assert.deepEqual(b.lanes.map((l) => [l.title, l.cards.length]), [["Todo", 3], ["Doing", 0], ["Done", 1]]);
    assert.equal(config(b, "Doing").prompt, "Do {title}");
  }
});

test("a lane overrides the file, which overrides the settings", () => {
  const b = board();
  const settings = { lanes: "todo, Other", run: "shared", limit: 5, agent: "codex", command: "", prompt: "global" };
  const doing = config(b, "Doing", settings);
  assert.deepEqual([doing.on, doing.run, doing.limit, doing.agent, doing.prompt], [true, "parallel", 2, "codex", "Do {title}"]);
  const todo = config(b, "Todo", settings);
  assert.deepEqual([todo.on, todo.run, todo.limit, todo.prompt], [true, "shared", 2, "global"]);
  assert.equal(config(b, "Done", settings).on, false);
  assert.equal(config(b, "Todo").on, false);
});

test("naming an agent replaces a command set further out", () => {
  const b = board("## A\n<!-- todo-board agent: codex -->\n\n- [ ] x\n");
  assert.equal(config(b, "A", { command: "run {task}" }).command, "");
  assert.equal(config(b, "A").agent, "codex");
});

test("a wrong setting is an error, not a guess", () => {
  const error = (line) => config(board(`## A\n<!-- todo-board\n${line}\n-->\n`), "A").error;
  assert.match(error("run: fast"), /run must be/);
  assert.match(error("agent: toString"), /agent must be/);
  assert.match(error("limit: -1"), /limit/);
  assert.match(error("colour: red"), /not a setting/);
  assert.match(error("whatever"), /key: value/);
  for (const field of ["card", "title", "notes", "file", "project"]) assert.match(error(`command: run "{${field}}"`), /command can only/);
  assert.equal(error("command: awk '{print}' {task}"), null);
});

test("only what a file has run or asked needs the user's agreement", () => {
  const b = (line) => board(`## A\n<!-- todo-board\n${line}\n-->\n`);
  assert.equal(config(b("run: parallel"), "A", { prompt: "mine", command: "mine" }).sensitive, null);
  assert.equal(config(b("prompt: theirs"), "A").sensitive, "prompt: theirs");
  assert.notEqual(config(b("command: a"), "A").sensitive, config(b("command: b"), "A").sensitive);
});

test("a comment in a code block, or never closed, is not a setting", () => {
  assert.equal(config(board("## A\n```\n<!-- todo-board run: queue -->\n```\n"), "A").on, false);
  assert.equal(config(board("## A\n<!-- todo-board\nrun: queue\n"), "A").on, false);
});

test("launching is turned on and off, keeping the lane's other settings", () => {
  const toggle = (b, title, on, settings = {}) => set_launch(b, lane(b, title).id, toggled_entries(settings, b, lane(b, title), on));
  const text = "## A\n\n- [ ] x\n\n## B\n";
  const on = toggle(board(text), "A", true);
  assert.equal(write_board(on), "## A\n<!-- todo-board\nrun: queue\n-->\n\n- [ ] x\n\n## B\n");
  assert.equal(config(on, "A").on, true);
  assert.equal(write_board(toggle(on, "A", false)), text);
  assert.equal(config(toggle(board(text), "B", true), "B").on, true);

  const off = toggle(board(), "Doing", false);
  assert.equal(config(off, "Doing").on, false);
  assert.equal(config(off, "Doing").prompt, "Do {title}");
  assert.equal(config(toggle(board(text), "A", false, { lanes: "A" }), "A", { lanes: "A" }).on, false);
});

// ---- Task -------------------------------------------------------------------

const render = (b, prompt = "", path = "/work/app") =>
  render_task({ board: b, card: b.lanes[0].cards[0], from: "Todo", to: "Doing", path: "docs/TODO.md", project: { name: "app", path }, prompt });

test("a prompt is filled with the card and where it came from", () => {
  const { prompt, json } = render(board(), "{title}|{notes}|{subtasks}|{tags}|{due}|{file}|{from}>{to}>{done}|{project}|{other}");
  assert.equal(prompt, "One|Why it matters.|- [ ] first|#web|2026-12-01|/work/app/docs/TODO.md|Todo>Doing>Done|/work/app|{other}\n");
  const data = JSON.parse(json);
  assert.equal(data.card.markdown, "- [ ] One #web 📅 2026-12-01\n  Why it matters.\n  - [ ] first");
  assert.deepEqual([data.from, data.to, data.done_lane, data.project.path], ["Todo", "Doing", "Done", "/work/app"]);
  assert.match(render(board(), "{file}", "C:\\app").prompt, /^C:\\app\\docs\\TODO\.md\n$/);
});

test("placeholders in a card stay as they are", () => {
  assert.equal(render(board("## A\n\n- [ ] use {file} $& now\n"), "{title}").prompt, "use {file} $& now\n");
});

test("the usual prompt says where a finished card goes", () => {
  assert.match(render(board()).prompt, /top of the “Done” lane/);
  assert.doesNotMatch(render(board("## A\n\n- [ ] x\n")).prompt, /“”/);
});

// ---- Terminal ---------------------------------------------------------------

function fake_muxy({ not_ready = 0 } = {}) {
  const files = {};
  const folders = new Set();
  const calls = [];
  const muxy = {
    files: {
      list: async (path) => {
        if (!folders.has(path)) throw new Error("no such folder");
        return Object.keys(files).filter((name) => name.startsWith(`${path}/`)).map((name) => ({ name: name.slice(path.length + 1) }));
      },
      mkdir: async (path) => void folders.add(path),
      write: async (path, text) => void (files[path] = text),
    },
    tabs: { open: async (request) => (calls.push(["open", request]), "tab-1") },
    panes: {
      list: async () => [{ id: "pane-1", tabID: "tab-1" }],
      focus: async (id) => void calls.push(["focus", id]),
      send: async (id, text) => {
        if (not_ready-- > 0) throw new Error(`pane surface not ready ${id} (waited 0.0s)`);
        calls.push(["send", text]);
      },
    },
  };
  return { muxy, files, calls };
}
const no_wait = async () => {};

test("no text of the card reaches a command", async () => {
  const nasty = "\"; rm -rf ~ $(id) `id` 'x' %PATH% & del";
  const b = board(`## A\n\n- [ ] ${nasty}\n  more "$(id)"\n`);
  for (const settings of [{}, ...Object.keys(AGENTS).map((agent) => ({ agent })), { command: "work {task} {json} {slot}" }]) {
    const { muxy, files, calls } = fake_muxy();
    await start_task(muxy, { config: config(b, "A", settings), slot: 1, tab: null, texts: render(b) }, no_wait);
    const { command } = calls[0][1];
    assert.match(command, /^[\w "./-]+$/);
    assert.match(command, /\.todo-board\/task-1\.md/);
    assert.ok(files[".todo-board/task-1.md"].includes(nasty));
    assert.equal(files[".todo-board/.gitignore"], "*\n");
  }
});

test("agents that need a flag for their first message get it", () => {
  const command = (agent) => command_for({ agent, command: "" }, { task: "T" });
  assert.equal(command("copilot"), 'copilot -i "Follow the instructions in T"');
  assert.equal(command("antigravity"), 'agy -i "Follow the instructions in T"');
  assert.equal(command("opencode"), 'opencode --prompt "Follow the instructions in T"');
});

test("commands get the task's files and number", () => {
  assert.equal(command_for({ command: "a {task} {json} {slot} {x}" }, { task: "T", json: "J", slot: 2 }), "a T J 2 {x}");
});

test("a shared terminal is typed into once it is on screen, Enter apart", async () => {
  const { muxy, calls } = fake_muxy({ not_ready: 2 });
  const task = { config: config(board(), "Doing"), slot: 3, texts: { prompt: "p", json: "{}" } };
  assert.equal(await start_task(muxy, { ...task, tab: "tab-1" }, no_wait), "tab-1");
  assert.deepEqual(calls, [["focus", "pane-1"], ["send", "Follow the instructions in .todo-board/task-3.md"], ["send", "\r"]]);
  calls.length = 0;
  await start_task(muxy, { ...task, tab: "gone" }, no_wait);
  assert.equal(calls[0][0], "open");
});

// ---- Queue ------------------------------------------------------------------

const settle = () => new Promise((resolve) => setImmediate(resolve));

/** A board whose cards are moved to "Doing" and launched there. */
function setup(run, { limit = 0, start } = {}) {
  const t = { board: board("## Todo\n\n- [ ] a\n- [ ] b\n- [ ] c\n\n## Doing\n\n## Done\n"), started: [], timers: new Map(), time: 0, failures: [], ready: true };
  t.config = { on: true, run, limit, error: null };
  const host = {
    config: () => t.config,
    start: async (job, _, slot, tab) => {
      t.started.push([t.name(job.card), slot, tab]);
      return start ? start(job, t) : (tab ?? `tab-${t.name(job.card)}`);
    },
    ready: async () => t.ready,
    on_change: (failed) => failed && t.failures.push(failed.error),
  };
  const clock = { now: () => t.time, later: (run) => (t.timers.set(t.timers.size, run), t.timers.size - 1), cancel: (id) => t.timers.delete(id) };
  t.new_queue = () => new LaunchQueue(host, clock);
  t.queue = t.new_queue();
  const all = t.board.lanes.flatMap((l) => l.cards);
  t.name = (id) => all.find((card) => card.id === id).text;
  t.id = (name) => all.find((card) => card.text === name).id;
  t.names = () => t.started.map(([name]) => name).join("");
  t.elapse = async () => {
    const due = [...t.timers.values()];
    t.timers.clear();
    due.forEach((go) => go());
    await settle();
  };
  t.move = async (name, to) => {
    t.board = move_card(t.board, t.id(name), lane(t.board, to).id, Infinity);
    t.queue.follow(t.board);
    if (to === "Doing") t.queue.arrive(t.id(name), lane(t.board, to).id, "Todo");
    await settle();
  };
  t.launch = async (...names) => {
    for (const name of names) await t.move(name, "Doing");
    await t.elapse();
  };
  t.state = (name) => t.queue.job(t.id(name))?.state ?? null;
  return t;
}

test("queue: the next card starts when the one before leaves the lane", async () => {
  const t = setup("queue");
  await t.launch("a", "b", "c");
  assert.equal(t.names(), "a");
  assert.equal(t.state("b"), "queued");
  await t.move("a", "Done");
  assert.equal(t.names(), "ab");
  t.queue.tab_closed("tab-b");
  await settle();
  assert.equal(t.names(), "abc");
});

test("parallel: all start, or as many as the limit", async () => {
  const free = setup("parallel");
  await free.launch("a", "b", "c");
  assert.deepEqual(free.started.map(([name, slot]) => name + slot), ["a1", "b2", "c3"]);
  const two = setup("parallel", { limit: 2 });
  await two.launch("a", "b", "c");
  assert.equal(two.names(), "ab");
  await two.move("a", "Done");
  assert.equal(two.names(), "abc");
});

test("shared: later cards go to the first one's terminal, until it closes", async () => {
  const t = setup("shared");
  await t.launch("a", "b", "c");
  await t.move("a", "Done");
  assert.deepEqual(t.started.map(([, , tab]) => tab), [null, "tab-a"]);
  t.queue.tab_closed("tab-a");
  await settle();
  assert.deepEqual(t.started.map(([, , tab]) => tab), [null, "tab-a", null]);
});

test("shared: a busy or asking agent is not typed into", async () => {
  const t = setup("shared");
  await t.launch("a", "b");
  t.ready = false;
  await t.move("a", "Done");
  assert.equal(t.names(), "a");
  assert.equal(t.state("b"), "queued");
  t.ready = true;
  await t.queue.pump();
  assert.deepEqual(t.started[1].slice(0, 1).concat(t.started[1][2]), ["b", "tab-a"]);
});

test("a terminal is ready when every agent of its worktree is idle", async () => {
  const ready = (agents, tab = "t") =>
    is_ready({ panes: { list: async () => [{ id: "p", tabID: "t", worktreeID: "w" }] }, agents: { list: async () => agents } }, tab);
  const agent = (status, worktreeID = "w") => [{ worktreeID, paneID: "other", status }];
  assert.equal(await ready(agent("waiting")), false);
  assert.equal(await ready(agent("working")), false);
  assert.equal(await ready(agent("idle")), true);
  assert.equal(await ready(agent("working", "elsewhere")), true);
  assert.equal(await ready([]), true);
  assert.equal(await ready(agent("working"), "closed"), true);
});

test("a task file is not reused before its agent had time to read it", async () => {
  const t = setup("queue");
  await t.launch("a", "b");
  await t.move("a", "Done");
  assert.equal(t.started[1][1], 2);
  await t.launch("c");
  t.time = 61000;
  await t.move("b", "Done");
  assert.equal(t.started[2][1], 1);
});

test("a card that leaves, is cancelled or is deleted first never starts", async () => {
  const t = setup("parallel");
  await t.move("a", "Doing");
  await t.move("a", "Todo");
  await t.move("b", "Doing");
  t.queue.drop(t.id("b"));
  await t.move("c", "Doing");
  t.queue.follow(remove_card(t.board, t.id("c")));
  await t.elapse();
  assert.equal(t.names(), "");
  assert.equal(t.queue.jobs.length, 0);
});

test("a refusal by the user goes on with the next card", async () => {
  const t = setup("queue", { start: (job, { name }) => (name(job.card) === "a" ? null : "tab") });
  await t.launch("a", "b");
  assert.equal(t.state("a"), null);
  assert.equal(t.state("b"), "running");
});

test("an error stops the cards behind too, and is told once", async () => {
  const t = setup("queue", { start: () => Promise.reject(new Error("denied")) });
  await t.launch("a", "b", "c");
  assert.equal(t.names(), "a");
  assert.deepEqual(["a", "b", "c"].map(t.state), ["failed", "failed", "failed"]);
  assert.deepEqual(t.failures, ["denied"]);
});

test("turning a lane off drops what waits, but not what the user started by hand", async () => {
  const t = setup("queue");
  await t.launch("a", "b");
  t.config = { ...t.config, on: false };
  await t.move("a", "Done");
  assert.equal(t.state("b"), null);
  t.queue.arrive(t.id("b"), lane(t.board, "Doing").id, null, { delay: 0, manual: true });
  await settle();
  assert.equal(t.state("b"), "running");
});

test("a reopened panel goes on where it was", async () => {
  const t = setup("queue");
  await t.launch("a", "b");
  await t.move("c", "Doing");
  const saved = JSON.parse(JSON.stringify(t.queue.save(t.board)));
  t.queue.close();
  await t.elapse();
  assert.equal(t.names(), "a");

  t.queue = t.new_queue();
  t.queue.restore(saved, t.board, new Set(["tab-a"]));
  await settle();
  assert.deepEqual(["a", "b", "c"].map(t.state), ["running", "queued", null]);
  assert.equal(t.names(), "a");

  t.queue = t.new_queue();
  t.queue.restore(saved, t.board, new Set());
  await settle();
  assert.deepEqual(["a", "b"].map(t.state), [null, "running"]);
  t.queue = t.new_queue();
  for (const broken of [null, 3, {}, { jobs: [] }]) t.queue.restore(broken, t.board, new Set());
  assert.equal(done_lane(t.board).title, "Done");
});

test("the default clock calls timers the way browsers accept", (t) => {
  const plain_only = (value) =>
    function (...args) {
      if (this !== undefined && this !== globalThis) throw new TypeError("Illegal invocation");
      return value(...args);
    };
  t.mock.method(globalThis, "setTimeout", plain_only(() => 7));
  t.mock.method(globalThis, "clearTimeout", plain_only((timer) => assert.ok(timer === 7 || timer == null)));
  const queue = new LaunchQueue({ config: () => null, start: () => null, on_change: () => {} });
  queue.arrive(1, 1, null);
  queue.drop(1);
  assert.equal(queue.jobs.length, 0);
});
