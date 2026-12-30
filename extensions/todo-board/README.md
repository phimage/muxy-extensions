# TODO Board

Shows a project's `TODO.md`, or any other Markdown task file, as a kanban board
in [Muxy](https://muxy.app). The file is the only copy: every change on the board
is a change to the file, so the board is versioned with the repo, and agents or
editors working on the same file keep working.

![TODO Board](public/assets/screenshot-1.png)

## Features

- Lanes as columns (board view) or stacked (list view), with card counts.
  Lanes fold.
- Cards show their `#tags`, due date, subtask progress and notes. Due dates are
  `📅 YYYY-MM-DD`, `@{YYYY-MM-DD}` or `due:YYYY-MM-DD`; overdue ones stand out.
- A details sheet edits a card's title, tags, due date, subtasks and notes.
- Tick, edit, add, move, reorder and delete cards; copy one as Markdown.
- Add, rename, move and delete lanes, and choose the done lane.
- Filter by text or `#tag`, and hide done cards.
- Undo and redo. A change to the file made elsewhere clears the history.
- Context menus on cards, lanes and subtasks, and a board menu.
- Opens `TODO.md` or `TASKS.md` at the project's root, or another `.md` file you
  pick by clicking the file name. The file, view and hidden cards are
  remembered per project.
- Follows the file: what an agent changes in it shows up on the board.
- [Starts an AI agent](#launching-agents) on a card when you move it to a lane
  you chose, in a terminal of the project.

Toggle the panel from the top bar or with `Ctrl+Opt+B`.

### Keys

| Key | Action |
| --- | --- |
| Arrows or `h` `j` `k` `l` | Select a card or lane |
| `Shift` + those | Move the card |
| `Home`, `End` | First or last card of the lane |
| `Space`, `Enter`, `i` | Tick, edit, open details |
| `o`, `O` | New card below or above |
| `m`, `Delete` | Move menu, delete card |
| `n`, `r`, `[`, `]`, `Shift+D` | New, rename, move left, move right, delete lane |
| `c`, `f` | Done lane on or off, fold lane |
| `/`, `.`, `v`, `Esc` | Filter, hide done, board or list, clear |
| `Cmd+Z`, `Shift+Cmd+Z`, `Cmd+C` | Undo, redo, copy card |

## Launching agents

Moving a card to a lane can start an agent on it in a Muxy terminal. It is off
until you choose the lanes: tick **Launch agent on arrival** in a lane's menu, or
name them in **Settings → Extensions → TODO Board**. You have 5 seconds to cancel.
**Start agent** in a card's menu starts one anywhere.

| Setting | Meaning | Default |
| --- | --- | --- |
| `lanes` | Titles of the lanes that launch, separated by commas | none |
| `run` | `queue`: one card at a time, each in a new terminal<br>`parallel`: a new terminal for each card at once<br>`shared`: one terminal per lane, given one card after the other<br>`off` | `queue` |
| `limit` | Most agents at once per lane, with `parallel`; 0 is no limit | `0` |
| `agent` | `claude`, `codex`, `opencode`, `copilot`, `cursor-agent`, `droid`, `pi`, `omp` (Oh My Pi) or `antigravity`. It has to be installed. For another, use `command` | `claude` |
| `command` | A shell command to run instead of an agent | |
| `prompt` | What to ask, on one line | do the card, then move it to the done lane |

A comment in the task file overrides them: above the first lane for the whole
file, under a lane's heading for that lane, which it also turns on.

```markdown
## Doing
<!-- todo-board
run: parallel
limit: 3
prompt: Fix this, then run the tests. {card}
-->
```

- A **prompt** can use `{card}` (its Markdown), `{title}`, `{notes}`,
  `{subtasks}`, `{tags}`, `{due}`, `{file}` (the board's full path), `{from}` and
  `{to}` (lanes), `{done}` (the done lane) and `{project}` (its folder).
- A **command** can use `{task}`, a Markdown file with the prompt, `{json}`, a
  file with all of the above, and `{slot}`, the number in their names. They are
  written to `.todo-board/`, which git ignores. Text of a card is never put in a
  command, where a shell could run it.
- When a file sets `agent`, `command` or `prompt`, you are shown them and asked
  before they are first used, and again when they change.
- A card counts as finished when it leaves the lane, whether the agent or you
  move it, or when its terminal closes. Then the next one starts. If an agent
  forgets, choose **Stop waiting for agent** in the card's menu.
- A `shared` agent gets its next card once no agent in the folder is working or
  asking something, so that a question is never answered by mistake.
- Only moving a card on the board launches. Undo, ticking a card, and changes
  made to the file elsewhere don't.
- Cards that wait only start while the panel is open. They are kept until then.
- Agents running in parallel share the project's folder.

Muxy asks before it runs a command, types into a terminal or writes a file;
choose **Allow & Remember** to be asked only once for each.

## Agent skill

[`skill/SKILL.md`](skill/SKILL.md) tells an agent how to edit the board. Choose
**Install agent skill** in the board menu to write it to `todo-board/SKILL.md`
in each of the project's skills folders (`.claude`, `.agents`, `.codex`,
`.cursor`). Without one, `.claude/skills` is created. A skill you changed is
only replaced if you agree.

## The format

The board reads what most repos already have, and
[Obsidian Kanban](https://github.com/mgmeyers/obsidian-kanban) files:

```markdown
# Project TODO

## Todo

- [ ] A card
  Its notes are the indented lines under it.
  - [ ] A subtask

## Done

- [x] A finished card
```

- A level-2 heading (`## Title`) starts a lane, and the list items under it are
  its cards: `- [ ] open`, `- [x] done`, or a plain `- text`. `*`, `+`, `1.` and
  `1)` lists work too, and `[-]` (cancelled) counts as done.
- Before the first lane only checkbox items are cards. They show in a column
  without a title.
- What is indented under a card belongs to it and moves with it. Checkbox items
  in there are its subtasks.
- Code blocks and a leading YAML frontmatter are never read as lanes or cards.
- The done lane is the first with a `**Complete**` line under its heading, or
  else the first titled Done, Complete, Completed, Finished, Closed or Shipped.
  Cards moved there are marked done, and cards moved out are reopened. Ticking a
  card moves it there.
- `#tags` (not `#123`) and the first due date are shown as chips; in the file
  they stay part of the card’s text.

## Your file is safe

- Opening a file never writes to it. An edit changes only the lines it is about:
  prose, spacing, line endings and Obsidian settings stay byte for byte.
- An edit that would change how the rest of the file reads is refused.
- The file is read again right before each write. If it changed meanwhile,
  nothing is written, and you choose which version to keep.
- If the file changes while Muxy is asking you to allow a write, the board tells
  you and can put the other version back.

Muxy can't lock a file, so a change made in the instant between that last read
and the write can still be missed.

## Permissions

| Permission | Why |
| --- | --- |
| `files:read` | Read the task file, notice changes to it, and list the project's Markdown files. |
| `files:write` | Save your changes to the task file, install the agent skill, and write an agent's task to `.todo-board/`. Muxy asks first; choose **Allow & Remember** to be asked only once. |
| `projects:read` | Know which project is open. |
| `storage:read`, `storage:write` | Remember each project’s file and view. |
| `agents:read` | Wait until a shared agent is idle before giving it the next task. |
| `tabs:write` | Open the terminals agents run in, and the file in the Files extension’s editor. |
| `panes:read`, `panes:write` | Find a shared agent’s terminal and type its next task into it. |
| `panels:write` | Show the panel. |

## Development

```bash
npm install
npm test
npm run build
```

- `src/board/` reads, edits and writes the format. It has no DOM dependency.
- `src/store.js` keeps a board in step with its file and handles conflicts.
- `src/launch/` decides which agents start, and starts them.
- `src/app.js` draws the panel.
