# Claude Swarm Panel

**A live dashboard for Claude Code, inside VS Code.** Watch what the agent is reading, editing and running as it happens, without scrolling through the terminal.

![VS Code](https://img.shields.io/badge/VS%20Code-1.100%2B-007ACC) ![JavaScript](https://img.shields.io/badge/JavaScript-no%20dependencies-F7DF1E) ![License](https://img.shields.io/badge/license-MIT-green)

## Features

- **Agent graph:** the lead agent, its tools (read, search, edit, command, web, agent) and any subagents. Active nodes light up as events arrive.
- **Steps:** the last prompt, the agent's own step descriptions, and the commands under each step.
- **Event feed:** a timestamped stream of tool calls.
- **Session sidebar:** a view in the secondary side bar for following sessions and starting new ones.

## How it works

The extension tails the session logs Claude Code already writes to `~/.claude/projects`, including subagent logs. No hooks, no configuration, no runtime dependencies. Everything stays on your machine.

## Install

```powershell
npx --yes @vscode/vsce@3 package -o claude-swarm-panel.vsix
code --install-extension claude-swarm-panel.vsix --force
```

Then run **Developer: Restart Extension Host**. Open the dashboard from the command palette with **Claude Merkez'i Aç**.

The interface is in Turkish. The log format is internal to Claude Code and may change between versions.

## Türkçe

Claude Code oturumunu VS Code içinde canlı gösteren panel: ajan şeması, adımlar, olay akışı ve oturum kenar çubuğu. Claude Code'un kendi kayıtlarını okur; ek ayar gerekmez, veri bilgisayardan çıkmaz.

## License

[MIT](LICENSE). Unofficial project, not affiliated with Anthropic.
