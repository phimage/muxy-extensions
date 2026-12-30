// Which cards agents work on, and which wait. It has no DOM or `muxy`
// dependency. A card is finished when it leaves the lane it was launched in, or
// when its terminal closes; Muxy doesn't tell each terminal's agent apart.
//
// `host` provides:
// - `config(laneID)`: the lane's launch settings, or null without such a lane
// - `start(job, config, slot, tab)`: starts a card's agent, in the shared
//   terminal `tab` if there is one. Resolves to its tab's id, or null if the
//   user would rather not.
// - `ready(tab)`: resolves to whether a shared terminal can be typed into now.
//   When that changes, `pump` has to be called.
// - `on_change(job)`: runs after every change; `job` is one that just failed

import { find_card } from "../board/parse.js";
import { capacity } from "./config.js";

export const DELAY_MS = 5000;
// An agent reads its task file some time after it starts: until then another
// card must not take the file over.
const SLOT_REST_MS = 60000;

const message_of = (error) => String(error?.message ?? error).split("\n")[0];
const is_active = (job) => job.state === "starting" || job.state === "running";

export class LaunchQueue {
  // Browsers only take `setTimeout` as a plain call, not as a method of `clock`.
  constructor(host, { now = () => Date.now(), later = (run, ms) => setTimeout(run, ms), cancel = (timer) => clearTimeout(timer) } = {}) {
    this.host = host;
    this.clock = { now, later, cancel };
    // `{ card, lane, from, manual, state, slot, tab, error }`, in order of
    // arrival. States: "pending" (can still be cancelled), "queued",
    // "starting", "running" and "failed".
    this.jobs = [];
    // The terminal of each lane whose cards share one.
    this.shared = new Map();
    this.slots = new Map();
    this.pumping = null;
    // Whether something changed since the last look for cards to start.
    this.wanted = false;
    this.closed = false;
  }

  job(card) {
    return this.jobs.find((job) => job.card === card) ?? null;
  }

  /** Takes in a card that came to a lane, after a moment to cancel it. */
  arrive(card, lane, from, { delay = DELAY_MS, manual = false } = {}) {
    this.remove(this.job(card));
    const job = { card, lane, from, manual, state: "pending", slot: null, tab: null, error: null, timer: null };
    this.jobs.push(job);
    const ready = () => {
      job.state = "queued";
      void this.pump();
      this.host.on_change();
    };
    if (delay) job.timer = this.clock.later(ready, delay);
    else ready();
    this.host.on_change();
    return job;
  }

  remove(job) {
    if (!job) return false;
    this.clock.cancel(job.timer);
    this.jobs = this.jobs.filter((other) => other !== job);
    return true;
  }

  /** Forgets a card. An agent already on it goes on, but no longer holds others up. */
  drop(card) {
    if (!this.remove(this.job(card))) return;
    void this.pump();
    this.host.on_change();
  }

  /** Lets go of the cards that left their lane. */
  follow(board) {
    const gone = this.jobs.filter((job) => find_card(board, job.card)?.lane.id !== job.lane);
    gone.forEach((job) => this.remove(job));
    for (const lane of this.shared.keys()) if (!board.lanes.some((other) => other.id === lane)) this.shared.delete(lane);
    void this.pump();
    if (gone.length) this.host.on_change();
  }

  tab_closed(tab) {
    for (const [lane, shared] of this.shared) if (shared === tab) this.shared.delete(lane);
    const gone = this.jobs.filter((job) => job.tab === tab);
    gone.forEach((job) => this.remove(job));
    if (!gone.length) return;
    void this.pump();
    this.host.on_change();
  }

  close() {
    this.closed = true;
    this.jobs.forEach((job) => this.clock.cancel(job.timer));
  }

  /** The first card that can start, leaving out the lanes in `busy`. */
  next(busy) {
    for (const job of this.jobs.filter((candidate) => candidate.state === "queued")) {
      const config = this.host.config(job.lane);
      if (!config || (!config.on && !job.manual)) {
        this.remove(job);
        this.host.on_change();
        continue;
      }
      const active = this.jobs.filter((other) => other.lane === job.lane && is_active(other)).length;
      if (active < capacity(config) && !busy.has(job.lane)) return { job, config };
    }
    return null;
  }

  /** Starts what can start, one after the other: each may have to ask the user. */
  pump() {
    this.wanted = true;
    this.pumping ??= this.start_all();
    return this.pumping;
  }

  async start_all() {
    // Lets the change that led here finish first.
    await null;
    while (this.wanted && !this.closed) {
      this.wanted = false;
      const busy = new Set();
      for (let next = this.next(busy); next && !this.closed; next = this.next(busy)) {
        const { job, config } = next;
        const tab = config.run === "shared" ? this.shared.get(job.lane) : undefined;
        if (tab !== undefined && !(await this.is_ready(tab))) busy.add(job.lane);
        // The card may have gone while that was found out.
        else if (this.jobs.includes(job)) await this.start(job, config);
      }
    }
    this.pumping = null;
  }

  async is_ready(tab) {
    try {
      return await this.host.ready(tab);
    } catch {
      return false;
    }
  }

  async start(job, config) {
    job.state = "starting";
    job.slot = this.free_slot();
    this.host.on_change();
    try {
      if (config.error) throw new Error(config.error);
      const shares = config.run === "shared";
      const tab = await this.host.start(job, config, job.slot, shares ? (this.shared.get(job.lane) ?? null) : null);
      this.slots.set(job.slot, this.clock.now());
      if (tab === null) this.remove(job);
      else {
        if (shares) this.shared.set(job.lane, tab);
        Object.assign(job, { state: "running", tab });
      }
      this.host.on_change();
    } catch (error) {
      const { jobs } = this;
      // What stopped this card would stop those behind it: don't ask for each.
      for (const other of jobs) {
        if (other !== job && !(other.lane === job.lane && other.state === "queued")) continue;
        Object.assign(other, { state: "failed", slot: null, error: message_of(error) });
      }
      this.host.on_change(jobs.includes(job) ? job : undefined);
    }
  }

  /** The lowest free number, so that commands, and Muxy's approvals of them, repeat. */
  free_slot() {
    const taken = new Set(this.jobs.filter(is_active).map((job) => job.slot));
    let slot = 1;
    while (taken.has(slot) || this.clock.now() - (this.slots.get(slot) ?? -Infinity) < SLOT_REST_MS) slot += 1;
    return slot;
  }

  // ---- Keeping it while the panel is closed -----------------------------------

  /** What to store, by text because ids don't outlive the panel; null when idle. */
  save(board) {
    const title = (id) => board.lanes.find((lane) => lane.id === id)?.title ?? null;
    const jobs = this.jobs
      .filter((job) => job.state === "queued" || job.state === "running")
      .map(({ card, lane, from, manual, state, slot, tab }) => ({
        text: find_card(board, card)?.card.text ?? null,
        lane: title(lane),
        from,
        manual,
        state,
        slot,
        tab,
      }))
      .filter((job) => job.text !== null);
    const shared = [...this.shared].map(([lane, tab]) => [title(lane), tab]);
    return jobs.length || shared.length ? { jobs, shared } : null;
  }

  /** Takes back what `save` gave. `tabs` are the ids of the terminals still open. */
  restore(saved, board, tabs) {
    if (!Array.isArray(saved?.jobs) || !Array.isArray(saved.shared)) return;
    for (const [title, tab] of saved.shared) {
      const lane = board.lanes.find((other) => other.title === title);
      if (lane && tabs.has(tab)) this.shared.set(lane.id, tab);
    }
    const restored = [];
    for (const { text, lane: title, from, manual, state, slot, tab } of saved.jobs) {
      if (state === "running" && !tabs.has(tab)) continue;
      const taken = (id) => this.job(id) !== null || restored.some((job) => job.card === id);
      const lanes = board.lanes.filter((lane) => lane.title === title);
      const lane = lanes.find((other) => other.cards.some((card) => card.text === text && !taken(card.id)));
      if (!lane) continue;
      const card = lane.cards.find((other) => other.text === text && !taken(other.id));
      restored.push({ card: card.id, lane: lane.id, from, manual: manual === true, state: state === "running" ? "running" : "queued", slot, tab, error: null, timer: null });
    }
    this.jobs.unshift(...restored);
    void this.pump();
    if (restored.length) this.host.on_change();
  }
}
