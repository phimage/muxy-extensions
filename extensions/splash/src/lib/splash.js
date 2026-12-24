export const POLL_MS = 5000;
export const DEFAULT_PORT = 8000;

const MODEL_ID = /^[A-Za-z0-9_][A-Za-z0-9._-]*\/[A-Za-z0-9_][A-Za-z0-9._-]*(:[A-Za-z0-9][A-Za-z0-9._-]*)?$/;

const PHASES = {
  starting: "preparing model",
  loading: "loading model",
  warming: "warming up",
  recovering: "recovering",
};

export function makeId() {
  return `srv_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function parsePort(raw) {
  const text = String(raw ?? "").trim();
  if (!/^\d{1,5}$/.test(text)) return null;
  const port = Number(text);
  return port >= 1 && port <= 65535 ? port : null;
}

export function isModelId(value) {
  return MODEL_ID.test(String(value || ""));
}

export function safeJsonParse(text) {
  try {
    const value = JSON.parse(String(text || ""));
    return value && typeof value === "object" ? value : null;
  } catch {
    return null;
  }
}

export function errMessage(err, limit = 140) {
  const message = String(err?.message || err || "request failed").trim();
  return message.length > limit ? `${message.slice(0, limit - 1)}…` : message;
}

export function shellQuote(value) {
  return `'${String(value).replace(/'/g, "'\\''")}'`;
}

function lines(stdout) {
  return String(stdout || "")
    .split("\n")
    .map((line) => {
      const space = line.indexOf(" ");
      return space === -1 ? [line, ""] : [line.slice(0, space), line.slice(space + 1)];
    });
}

export function parseInfo(stdout) {
  const info = { version: null, memoryGB: 0, agents: [], models: [] };
  const suggested = [];
  const installed = new Set();
  for (const [key, value] of lines(stdout)) {
    if (key === "version") info.version = value.replace(/^splash\s+/i, "").trim() || null;
    else if (key === "memory") info.memoryGB = Math.round((Number(value) || 0) / 1024 ** 3);
    else if (key === "agent") {
      const [name, found] = value.split(" ");
      if (/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(name)) info.agents.push({ name, installed: found === "1" });
    } else if (key === "installed") {
      if (isModelId(value)) installed.add(value);
    } else if (key === "suggested") {
      const [id, title, memory, size, about] = value.split("\t");
      if (isModelId(id)) {
        suggested.push({ id, title: title || "", memoryGB: Number(memory) || 0, sizeGB: Number(size) || 0, about: about || "" });
      }
    }
  }

  const known = new Set(suggested.map((model) => model.id));
  const extra = [...installed]
    .filter((id) => !known.has(id))
    .sort()
    .map((id) => ({ id, title: "", memoryGB: 0, sizeGB: 0, about: "" }));
  const rank = (model) => (model.installed ? 0 : model.fits ? 1 : 2);
  // Sorting is stable, so each group keeps Splash's own best-first order.
  info.models = [...extra, ...suggested]
    .map((model) => ({
      ...model,
      installed: installed.has(model.id),
      fits: !info.memoryGB || model.memoryGB <= info.memoryGB,
    }))
    .sort((a, b) => rank(a) - rank(b));
  return info;
}

export function parseStatuses(stdout) {
  const raw = new Map();
  let current = null;
  for (const [key, value] of lines(stdout)) {
    if (key === "port") {
      current = {};
      raw.set(Number(value), current);
    } else if (current && key) current[key] = value;
  }
  return new Map([...raw].map(([port, entry]) => [port, toStatus(entry)]));
}

function toStatus(entry) {
  const record = safeJsonParse(entry.record);
  const alive = entry.alive === "1";
  const lock = alive ? safeJsonParse(entry.lock) : null;
  const status = { state: "offline", model: lock?.model || null, context: 0, detail: null };

  if (entry.http === "200") {
    const served = safeJsonParse(entry.body)?.data?.[0];
    if (served?.owned_by !== "splash") return { ...status, state: "conflict", detail: "port used by another server" };
    return { ...status, state: "online", model: String(served.id), context: Number(served.context_length) || 0 };
  }
  if (alive && PHASES[record?.phase]) return { ...status, state: "starting", detail: PHASES[record.phase] };
  if (alive && record?.phase === "ready") {
    if (entry.http === "401") return { ...status, state: "online", detail: "API key required" };
    return { ...status, state: "starting", detail: "not answering" };
  }
  if (entry.http && entry.http !== "000") return { ...status, state: "conflict", detail: "port used by another server" };
  if (record?.phase === "failed") {
    return { ...status, detail: errMessage(record.failure?.message || "last start failed") };
  }
  return status;
}

export function modelSubtitle(model) {
  return [
    model.installed ? "Installed" : model.sizeGB ? `${model.sizeGB} GB download` : null,
    model.fits ? null : `needs a ${model.memoryGB} GB Mac`,
    model.about,
  ]
    .filter(Boolean)
    .join(" · ");
}

export function formatContext(tokens) {
  if (!tokens) return "";
  return tokens >= 1_000_000 ? `${+(tokens / 1_000_000).toFixed(1)}M context` : `${Math.round(tokens / 1024)}K context`;
}

export function filterModels(models, query) {
  const needle = String(query || "").trim().toLowerCase();
  if (!needle) return models;
  return models.filter((model) => `${model.id} ${model.title}`.toLowerCase().includes(needle));
}

export function buildServeCommand({ port, model, args }) {
  const parts = ["splash", "serve", "--model", shellQuote(model), "--port", String(port)];
  const extra = String(args || "").trim();
  if (extra) parts.push(extra);
  return parts.join(" ");
}

export function buildAgentCommand({ port, agent, args }) {
  const parts = ["splash", shellQuote(agent), "--port", String(port)];
  const extra = String(args || "").trim();
  if (extra) parts.push("--", extra);
  return parts.join(" ");
}
