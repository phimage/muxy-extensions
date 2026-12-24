import { clear, cls, h } from "@/lib/dom";
import icon, { brandIcon } from "@/lib/icons";
import { SplashStore } from "@/lib/store";
import {
  POLL_MS,
  buildAgentCommand,
  buildServeCommand,
  errMessage,
  filterModels,
  formatContext,
  isModelId,
  modelSubtitle,
} from "@/lib/splash";

const FIELD =
  "w-full rounded-md border border-border bg-surface px-2 py-1 text-[11px] text-foreground outline-none focus:border-primary";
const SMALL_BUTTON =
  "inline-flex items-center gap-1 rounded-md border border-border bg-surface px-2 py-1 text-[11px] text-muted-foreground outline-none transition-colors hover:border-primary hover:text-foreground";
const ROW_BUTTON =
  "flex w-7 shrink-0 items-center justify-center border-l border-border text-muted-foreground outline-none transition-colors hover:bg-accent";
const DOTS = {
  online: "bg-[color:var(--muxy-diff-add)]",
  starting: "bg-primary animate-pulse",
  conflict: "bg-[color:var(--muxy-diff-remove)]",
};

export class SplashPanel {
  constructor(root, { onLaunched = null } = {}) {
    this.root = root;
    this.onLaunched = onLaunched;
    this.store = new SplashStore();
    this.loading = true;
    this.message = "";
    this.launching = false;
    this.modelQuery = "";
    this.rendered = null;
  }

  async start() {
    const events = {
      "extension.splash.refresh": () => this.refresh(),
      "extension.splash.changed": () => this.reload(),
    };
    if (!this.onLaunched) events["extension.splash.addServer"] = () => this.promptAdd();
    for (const [name, handler] of Object.entries(events)) muxy.events.subscribe(name, handler);
    if (muxy.onFocus) muxy.onFocus((focused) => focused && !this.loading && this.poll());

    this.render();
    try {
      await this.store.load();
      await this.refresh();
    } catch (err) {
      this.message = errMessage(err);
    }
    this.loading = false;
    this.render();
    setInterval(() => this.poll(), POLL_MS);
  }

  async refresh() {
    await Promise.all([this.store.refreshInfo(), this.store.poll()]);
    this.loading = false;
    this.update();
  }

  async reload() {
    await this.store.load();
    await this.poll();
  }

  async poll() {
    const before = this.store.onlineCount();
    await this.store.poll();
    // A server that came up may have finished downloading a model.
    if (this.store.onlineCount() > before) await this.store.refreshInfo();
    this.update();
  }

  // Repaints only when something changed, so polling never closes an open menu.
  update() {
    if (this.signature() !== this.rendered) this.render();
    muxy.events
      .emit("extension.splash.status", { online: this.store.onlineCount(), total: this.store.servers.length })
      ?.catch?.(() => {});
  }

  signature() {
    const { servers, defaults, info, installed, error, status } = this.store;
    return JSON.stringify([
      servers, defaults, info, installed, error, [...status], this.message, this.launching, this.loading,
    ]);
  }

  async promptAdd() {
    const port = await muxy.dialog.prompt({
      title: "Add Splash server",
      message: "Port to serve on. Each server runs one model.",
      default: String(this.store.nextPort()),
    });
    if (port === null || port === undefined) return;
    const name = await muxy.dialog.prompt({
      title: "Name this server",
      message: `127.0.0.1:${port}`,
      default: `Port ${port}`,
    });
    if (name === null || name === undefined) return;
    const result = await this.store.addServer(port, name);
    this.message = result.ok ? "" : result.error;
    this.render();
    await this.poll();
  }

  async promptRename(server) {
    const name = await muxy.dialog.prompt({
      title: "Rename server",
      message: `127.0.0.1:${server.port}`,
      default: server.name,
    });
    if (!String(name || "").trim()) return;
    await this.store.updateServer(server.id, { name: name.trim() });
    this.update();
  }

  async confirmRemove(server) {
    const running = ["online", "starting"].includes(this.store.statusOf(server).state);
    const confirmed = await muxy.dialog.confirm({
      title: `Remove ${server.name}?`,
      message: running
        ? "It will be removed from the list but keeps running. Stop it with Ctrl+C in its terminal."
        : `Port ${server.port} will be removed from the list.`,
      style: "warning",
      default: "Remove",
      cancel: "Cancel",
    });
    if (!confirmed) return;
    await this.store.removeServer(server.id);
    this.update();
  }

  async open(command) {
    this.launching = true;
    this.message = "";
    this.render();
    try {
      await muxy.tabs.open({ kind: "terminal", command });
      if (this.onLaunched) {
        await muxy.events.emit("extension.splash.changed", {});
        this.onLaunched();
      }
    } catch (err) {
      this.message = errMessage(err);
    }
    this.launching = false;
    this.render();
  }

  async serve(server) {
    const model = this.store.modelOf(server);
    // Remember the model shown, even when it was only the default suggestion.
    await this.store.updateServer(server.id, { model });
    await this.open(buildServeCommand({ port: server.port, model, args: server.serveArgs }));
  }

  render() {
    const active = document.activeElement?.dataset?.focus;
    const selection = active ? [document.activeElement.selectionStart, document.activeElement.selectionEnd] : null;
    const scrolls = [...this.root.querySelectorAll("[data-scroll]")].map((node) => [node.dataset.scroll, node.scrollTop]);

    this.rendered = this.signature();
    clear(this.root);
    this.root.appendChild(this.view());

    for (const [name, top] of scrolls) {
      const node = this.root.querySelector(`[data-scroll="${name}"]`);
      if (node) node.scrollTop = top;
    }
    const field = active && this.root.querySelector(`[data-focus="${active}"]`);
    if (field) {
      field.focus();
      field.setSelectionRange(...selection);
    }
  }

  view() {
    return h(
      "div",
      { class: "flex h-full flex-col" },
      this.header(),
      h("div", { class: "min-h-0 flex-1 overflow-y-auto", "data-scroll": "body" }, this.body()),
    );
  }

  header() {
    const { info, servers } = this.store;
    return h(
      "div",
      { class: "flex items-center gap-1.5 border-b border-border px-2.5 py-2 text-[11px] text-muted-foreground" },
      brandIcon(14, "text-primary"),
      h("span", { class: "font-semibold uppercase" }, "Splash"),
      info.version ? h("span", { class: "font-mono text-[10px]" }, `v${info.version}`) : null,
      h("span", { class: "ml-auto" }),
      this.onLaunched
        ? null
        : h("button", { type: "button", title: "Add server", class: SMALL_BUTTON, onclick: () => this.promptAdd() },
            icon("plus", 12), "Add"),
      h("span", { class: "min-w-[34px] text-right font-mono" }, `${this.store.onlineCount()}/${servers.length}`),
    );
  }

  body() {
    if (this.loading) {
      return h("div", { class: "px-4 py-8 text-center text-[12px] text-muted-foreground" }, "Checking Splash servers…");
    }
    const { servers, selected, installed, error } = this.store;
    return h(
      "div",
      { class: "flex flex-col gap-3 p-2.5" },
      installed === false ? this.missingBanner() : null,
      error ? this.warning(error) : null,
      this.message ? this.warning(this.message) : null,
      servers.length === 0
        ? h("div", { class: "py-6 text-center text-[12px] text-muted-foreground" }, "No servers yet. Add one to pick a model.")
        : h("div", { class: "flex flex-col gap-1.5" }, this.label("Servers"), servers.map((server) => this.serverRow(server))),
      selected ? this.detail(selected) : null,
    );
  }

  label(text) {
    return h("span", { class: "text-[10px] uppercase text-muted-foreground" }, text);
  }

  warning(text) {
    return h(
      "div",
      { class: "flex items-start gap-1.5 text-[11px] text-[color:var(--muxy-diff-remove)]" },
      icon("alert", 12, "mt-0.5"),
      h("span", { class: "min-w-0 break-words" }, text),
    );
  }

  missingBanner() {
    return h(
      "div",
      { class: "flex flex-col items-start gap-1.5 rounded-md border border-[color:var(--muxy-diff-remove)] bg-surface px-2.5 py-2" },
      this.warning("splash not found on PATH"),
      h("div", { class: "text-[11px] text-muted-foreground" }, "Install it with: brew install incoai/tap/splash"),
      h("button", { type: "button", class: SMALL_BUTTON, onclick: () => this.refresh() }, "Retry"),
    );
  }

  serverRow(server) {
    const status = this.store.statusOf(server);
    const selected = this.store.selected === server;
    const meta = [`:${server.port}`, status.detail || (status.state === "unknown" ? "not checked" : status.state), status.model]
      .filter(Boolean)
      .join(" · ");
    return h(
      "div",
      {
        class: cls(
          "flex items-stretch overflow-hidden rounded-md border bg-surface transition-colors",
          selected ? "border-primary" : "border-border hover:border-primary",
        ),
      },
      h(
        "button",
        {
          type: "button",
          title: meta,
          class: "flex min-w-0 flex-1 items-center gap-2 px-2.5 py-1.5 text-left outline-none hover:bg-accent",
          onclick: async () => {
            this.modelQuery = "";
            await this.store.setDefaults({ serverId: server.id });
            this.render();
          },
        },
        h("span", { class: cls("h-2 w-2 shrink-0 rounded-full", DOTS[status.state] || "bg-muted-foreground") }),
        h(
          "span",
          { class: "flex min-w-0 flex-col" },
          h("span", { class: "truncate text-[12px] font-medium text-foreground" }, server.name),
          h("span", { class: "truncate font-mono text-[10px] text-muted-foreground" }, meta),
        ),
      ),
      this.onLaunched
        ? null
        : [
            h("button", { type: "button", title: "Rename", class: cls(ROW_BUTTON, "hover:text-foreground"), onclick: () => this.promptRename(server) },
              icon("pencil", 12)),
            h("button", { type: "button", title: "Remove", class: cls(ROW_BUTTON, "hover:text-[color:var(--muxy-diff-remove)]"), onclick: () => this.confirmRemove(server) },
              icon("trash", 12)),
          ],
    );
  }

  detail(server) {
    const status = this.store.statusOf(server);
    const sections = {
      online: () => this.agentSection(server, status),
      starting: () =>
        h("div", { class: "text-[11px] text-muted-foreground" },
          `${status.model || "The model"} is not ready yet (${status.detail}). Progress is in its terminal; a first start downloads the model.`),
      conflict: () => this.warning(`Port ${server.port} is used by another program. Add a server on another port.`),
    };
    return h(
      "div",
      { class: "flex flex-col gap-2 border-t border-border pt-3" },
      (sections[status.state] || (() => this.serveSection(server)))(),
    );
  }

  serveSection(server) {
    const model = this.store.modelOf(server);
    const command = () => (model ? buildServeCommand({ port: server.port, model, args: server.serveArgs }) : "Pick a model");
    const preview = this.preview(command());
    const holder = h("div", null, this.modelList(server, model));
    return [
      this.label("Model"),
      h(
        "div",
        { class: "flex items-center gap-1.5 rounded-md border border-border bg-surface px-2 py-1 focus-within:border-primary" },
        icon("search", 12, "text-muted-foreground"),
        h("input", {
          type: "text",
          "data-focus": "model-search",
          value: this.modelQuery,
          placeholder: "Search, or type OWNER/REPO[:VARIANT]",
          class: "min-w-0 flex-1 bg-transparent text-[11px] text-foreground outline-none",
          oninput: (event) => {
            this.modelQuery = event.target.value;
            holder.replaceChildren(this.modelList(server, model));
          },
        }),
      ),
      holder,
      this.argsInput("serve-args", server.serveArgs, "Serve options, e.g. --max-context 128K", (value) => {
        server.serveArgs = value;
        preview.textContent = command();
      }, () => this.store.persistServers()),
      preview,
      this.actionButton("server", "Serve in new terminal", !model || this.store.installed === false, () => this.serve(server)),
    ];
  }

  modelList(server, selected) {
    const query = this.modelQuery.trim();
    const models = filterModels(this.store.info.models, query);
    const custom = [query, query ? null : selected].find(
      (id) => isModelId(id) && !this.store.info.models.some((model) => model.id === id),
    );
    if (custom) models.unshift({ id: custom, fits: true, about: "Custom Hugging Face model" });
    if (models.length === 0) {
      return h("div", { class: "px-1 py-2 text-[11px] text-muted-foreground" },
        query ? "No matching models. Type a full OWNER/REPO to use it." : "Type a Hugging Face model ID above.");
    }
    return h(
      "div",
      { class: "flex max-h-52 flex-col gap-1 overflow-y-auto", "data-scroll": "models" },
      models.map((model) =>
        h(
          "button",
          {
            type: "button",
            title: model.id,
            class: cls(
              "flex shrink-0 flex-col items-start rounded-md border px-2 py-1 text-left outline-none transition-colors",
              model.id === selected ? "border-primary bg-accent" : "border-transparent hover:border-border hover:bg-accent",
              !model.fits && "opacity-60",
            ),
            onclick: async () => {
              this.modelQuery = "";
              await this.store.updateServer(server.id, { model: model.id });
              this.render();
            },
          },
          h("span", { class: "max-w-full truncate font-mono text-[11px] text-foreground" }, model.id),
          h("span", { class: "max-w-full truncate text-[10px] text-muted-foreground" }, modelSubtitle(model)),
        ),
      ),
    );
  }

  agentSection(server, status) {
    const { agents } = this.store.info;
    const { defaults, agent } = this.store;
    const command = () => (agent ? buildAgentCommand({ port: server.port, agent, args: defaults.agentArgs }) : "No supported agent is installed");
    const preview = this.preview(command());
    return [
      this.label("Serving"),
      h(
        "div",
        { class: "rounded-md border border-border bg-surface px-2 py-1" },
        h("div", { class: "break-all font-mono text-[11px] text-foreground" }, status.model || "Unknown model"),
        h("div", { class: "text-[10px] text-muted-foreground" },
          [formatContext(status.context), status.detail, "Ctrl+C in its terminal stops it"].filter(Boolean).join(" · ")),
      ),
      this.label("Agent"),
      h(
        "select",
        {
          class: FIELD,
          onchange: async (event) => {
            await this.store.setDefaults({ agent: event.target.value });
            this.render();
          },
        },
        agents.map((item) =>
          h("option", { value: item.name, selected: item.name === agent, disabled: !item.installed },
            item.installed ? item.name : `${item.name} (not installed)`)),
      ),
      this.argsInput("agent-args", defaults.agentArgs, "Agent options (optional)", (value) => {
        defaults.agentArgs = value;
        preview.textContent = command();
      }, () => this.store.setDefaults({})),
      preview,
      this.actionButton("terminal", "Launch agent in new terminal", !agent, () => this.open(command())),
    ];
  }

  argsInput(name, value, placeholder, oninput, persist) {
    return h("input", {
      type: "text",
      "data-focus": name,
      value: value || "",
      placeholder,
      class: FIELD,
      oninput: (event) => oninput(event.target.value),
      onchange: persist,
    });
  }

  preview(text) {
    return h("pre", {
      class: "whitespace-pre-wrap break-all rounded-md border border-border bg-surface px-2 py-1.5 font-mono text-[10px] text-muted-foreground",
    }, text);
  }

  actionButton(symbol, text, unavailable, onclick) {
    const disabled = unavailable || this.launching;
    return h(
      "button",
      {
        type: "button",
        disabled,
        class: cls(
          "inline-flex w-full items-center justify-center gap-1.5 rounded-md border px-2 py-1.5 text-[11px] outline-none transition-colors",
          disabled
            ? "border-border bg-surface text-muted-foreground opacity-50"
            : "border-primary bg-accent text-foreground hover:bg-surface",
        ),
        onclick,
      },
      icon(symbol, 12),
      this.launching ? "Opening terminal…" : text,
    );
  }
}
