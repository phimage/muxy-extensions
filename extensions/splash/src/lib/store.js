import { INFO_SCRIPT, STATUS_SCRIPT } from "@/lib/scripts";
import { DEFAULT_PORT, errMessage, makeId, parseInfo, parsePort, parseStatuses } from "@/lib/splash";

const SERVERS_KEY = "servers";
const DEFAULTS_KEY = "defaults";
const UNKNOWN = { state: "unknown", model: null, context: 0, detail: null };

export class SplashStore {
  constructor() {
    this.servers = [];
    this.status = new Map();
    this.info = { version: null, memoryGB: 0, agents: [], models: [] };
    this.installed = null;
    this.error = null;
    this.defaults = { serverId: null, agent: null, agentArgs: "" };
    this.pollPromise = null;
  }

  async load() {
    const stored = await muxy.storage.get(SERVERS_KEY);
    if (Array.isArray(stored)) {
      this.servers = stored.filter((server) => server?.id && parsePort(server.port));
    } else {
      this.servers = [this.newServer(DEFAULT_PORT, "Local")];
      await this.persistServers();
    }
    const defaults = await muxy.storage.get(DEFAULTS_KEY);
    if (defaults && typeof defaults === "object") this.defaults = { ...this.defaults, ...defaults };
  }

  newServer(port, name) {
    return { id: makeId(), name, port, model: null, serveArgs: "" };
  }

  persistServers() {
    return muxy.storage.set(SERVERS_KEY, this.servers);
  }

  setDefaults(patch) {
    this.defaults = { ...this.defaults, ...patch };
    return muxy.storage.set(DEFAULTS_KEY, this.defaults);
  }

  get selected() {
    return this.servers.find((server) => server.id === this.defaults.serverId) || this.servers[0] || null;
  }

  statusOf(server) {
    return this.status.get(server.port) || UNKNOWN;
  }

  modelOf(server) {
    return server.model || this.info.models.find((model) => model.installed || model.fits)?.id || null;
  }

  get agent() {
    const { agents } = this.info;
    const usable = agents.filter((agent) => agent.installed);
    return usable.find((agent) => agent.name === this.defaults.agent)?.name || usable[0]?.name || null;
  }

  nextPort() {
    let port = DEFAULT_PORT;
    while (this.servers.some((server) => server.port === port)) port += 1;
    return port;
  }

  async addServer(rawPort, rawName) {
    const port = parsePort(rawPort);
    if (!port) return { ok: false, error: "Enter a port between 1 and 65535" };
    if (this.servers.some((server) => server.port === port)) {
      return { ok: false, error: `Port ${port} is already in the list` };
    }
    const server = this.newServer(port, String(rawName || "").trim() || `Port ${port}`);
    this.servers.push(server);
    await this.persistServers();
    await this.setDefaults({ serverId: server.id });
    return { ok: true, server };
  }

  async updateServer(id, patch) {
    this.servers = this.servers.map((server) => (server.id === id ? { ...server, ...patch } : server));
    await this.persistServers();
  }

  async removeServer(id) {
    this.servers = this.servers.filter((server) => server.id !== id);
    await this.persistServers();
  }

  async refreshInfo() {
    try {
      const result = await muxy.exec({ shell: INFO_SCRIPT, timeoutMs: 15000 });
      this.installed = result.exitCode !== 127;
      if (result.exitCode === 0) this.info = parseInfo(result.stdout);
      this.error = this.installed && result.exitCode !== 0 ? errMessage(result.stderr) : null;
    } catch (err) {
      this.error = errMessage(err);
    }
  }

  poll() {
    this.pollPromise ||= this.probe().finally(() => {
      this.pollPromise = null;
    });
    return this.pollPromise;
  }

  async probe() {
    if (this.servers.length === 0) return;
    const stdin = this.servers.map((server) => `${server.port}\n`).join("");
    try {
      const result = await muxy.exec({
        shell: STATUS_SCRIPT,
        stdin,
        timeoutMs: 5000 + this.servers.length * 2000,
      });
      this.status = parseStatuses(result.stdout);
    } catch (err) {
      const detail = errMessage(err);
      this.status = new Map(this.servers.map((server) => [server.port, { ...UNKNOWN, detail }]));
    }
  }

  onlineCount() {
    return this.servers.filter((server) => this.statusOf(server).state === "online").length;
  }
}
