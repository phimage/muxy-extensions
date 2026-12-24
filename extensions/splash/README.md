# Splash

Serve local models with [Splash](https://github.com/incoai/splash) on Apple silicon and launch
coding agents on them, without leaving Muxy.

Everything runs in a **new terminal tab in the current project**, with the command you would type
yourself:

```sh
splash serve --model 'unsloth/Qwen3.6-35B-A3B-GGUF:UD-Q2_K_XL' --port 8000
splash 'claude' --port 8000
```

## Requirements

- A Mac that runs Splash, with `splash` on your `PATH`: `brew install incoai/tap/splash`.
- At least one agent Splash supports: Claude Code, OpenCode, Codex, Hermes or Pi.

## Using it

Open the panel from the topbar icon or with `Splash: Toggle Panel`.

- **Serve**: select a stopped server, pick a model and press **Serve in new terminal**. Installed
  models come first, then Splash's suggestions that fit your Mac's memory. Type any
  `OWNER/REPO[:VARIANT]` to use another Hugging Face model. The first start downloads the model.
- **Launch an agent**: once the server is online, pick an agent and press **Launch agent in new
  terminal**.
- **Stop**: press Ctrl+C in the server's terminal.
- **Add a server**: each server is a local port running one model. The model and serve options
  are remembered per server.
- **Quick launch**: `Splash: Serve or Launch Agent…` opens the same controls in an overlay.

No keyboard shortcut is set by default.

## Permissions

| Permission | Why |
| --- | --- |
| `commands:exec` | Read Splash's version, agents, models and server status |
| `storage:read` / `storage:write` | Remember your servers and last choices |
| `tabs:write` | Open servers and agents in terminal tabs |
| `panels:write` | Open the quick-launch overlay |

Muxy asks before running anything. The two lookup scripts never change, so *Allow & remember*
covers exactly those scripts. Each new serve or launch command asks again.

## Notes

- Status comes from Splash's records in `~/Library/Application Support/Splash/runtime` and
  `http://127.0.0.1:PORT/v1/models`, checked every 5 seconds.
- Only servers on this Mac are supported, because Splash's agent commands connect over loopback.
- For a server started with an API key, set `SPLASH_API_KEY` in your shell so agents can connect.

## Development

```sh
npm install
npm run build
npm test
```

Then use **Load Unpacked** in Settings → Extensions.
