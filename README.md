<div align="center">

# Wrath of the Lich King Data MCP

Look up original Wrath of the Lich King game data from your AI assistant.

[![CI](https://img.shields.io/github/actions/workflow/status/denisdasilvarocha/wotlk-data-mcp/ci.yml?branch=main&label=CI)](https://github.com/denisdasilvarocha/wotlk-data-mcp/actions/workflows/ci.yml) [![npm version](https://img.shields.io/npm/v/wotlk-data-mcp)](https://www.npmjs.com/package/wotlk-data-mcp) [![Node.js 24.12.0 or later](https://img.shields.io/badge/Node.js-%E2%89%A524.12.0-339933)](package.json) [![WoW client build 12340](https://img.shields.io/badge/WoW_build-12340-336699)](data/manifest.json) [![Vite+ toolchain](https://img.shields.io/badge/Toolchain-Vite%2B-646CFF)](#development)

</div>

Players can look up drops, vendors, trainers, and crafting materials. Addon developers can look up Lua functions and events. Results cite sources from a read-only English-language snapshot for **3.3.5a (build 12340)**, not live realm or Wrath Classic data.

## Installation

Use **Node.js 24.12.0 or later**. Your MCP client must be able to find `node` and `npx` on its `PATH`.

The server is available on npm as [`wotlk-data-mcp`](https://www.npmjs.com/package/wotlk-data-mcp).

No global installation is needed. The npm package does not bundle the SQLite catalog: the first lookup downloads the matching compressed snapshot from [GitHub Releases](https://github.com/denisdasilvarocha/wotlk-data-mcp/releases), verifies it, and caches about **2.6 GB** locally. Later catalog queries run offline. To skip the database download, [use an existing snapshot](#use-a-local-snapshot).

Choose one setup below.

### Claude Code

```sh
claude mcp add --scope user --transport stdio wotlk -- npx -y wotlk-data-mcp
```

### Codex

```sh
codex mcp add wotlk -- npx -y wotlk-data-mcp
```

### Cursor

Merge the [generic JSON](#generic-mcpservers-json) into `~/.cursor/mcp.json` (all projects) or `.cursor/mcp.json` (current project). Cursor's CLI reads the same configuration; use `agent mcp list` to check it. Cursor documents file-based setup for custom servers rather than an `mcp add` command.

### Hermes Agent

```sh
hermes mcp add wotlk --command npx --args -y wotlk-data-mcp
```

### OpenClaw

```sh
openclaw mcp add wotlk --no-probe --command npx --arg -y --arg wotlk-data-mcp
```

### OpenCode

Run this from the project where you want to use the server. Add `--global` before `--` for all projects.

```sh
opencode mcp add wotlk -- npx -y wotlk-data-mcp
```

### Pi

```sh
pi mcp add wotlk -- npx -y wotlk-data-mcp
```

### Oh My Pi

Run `/mcp add` inside `omp`. Choose **User** or **Project**, name the server `wotlk`, and use the local stdio launch command:

```sh
npx -y wotlk-data-mcp
```

Alternatively, merge the [generic JSON](#generic-mcpservers-json) into `~/.omp/agent/mcp.json` or `.omp/mcp.json`.

### GitHub Copilot CLI

```sh
copilot mcp add wotlk -- npx -y wotlk-data-mcp
```

Inside an interactive session, you can instead run `/mcp add`, choose **STDIO**, and enter `npx -y wotlk-data-mcp` as the command.

### Generic `mcpServers` JSON

Merge `wotlk` into your client's existing `mcpServers` object. The client launches the server over stdio; there is no server URL.

```json
{
  "mcpServers": {
    "wotlk": {
      "command": "npx",
      "args": ["-y", "wotlk-data-mcp"]
    }
  }
}
```

## First lookup

Start a new client session and ask:

```text
Use the wotlk MCP server to look up item 49623. Give me its name, item level, and source.
```

The catalog identifies **Shadowmourne**, item level **284**, from `tdb:item_template`. The first call may take longer while the catalog downloads. If the client times out during that download, increase its MCP tool timeout or use a local snapshot.

For names rather than IDs, ask for an exact match and specify the record type. When a name is shared, check rank, faction, or difficulty before choosing a result.

### Use a local snapshot

If you already have a compatible build 12340 SQLite snapshot, append `--db` and its absolute path to the server's arguments, after `wotlk-data-mcp`. You can instead set `WOTLK_DATA_DB` in the server process environment. Restart the client after changing or replacing the snapshot. To use the cache in a fully offline setup, make the CLI and its dependencies available locally too; `npx` can contact npm independently of the catalog.

## Development

From a checkout, with Node.js 24.12.0 or later and [Vite+](https://viteplus.dev/guide/) installed:

```sh
vp install
vp check
vp test
vp run build
```

### Run from a checkout

To run from source, build as above, then restore the archive parts from the checkout. This writes or replaces `dist/catalog.sqlite` and needs about 2.6 GB of free space for the restored file.

```sh
node scripts/restore-catalog.mjs
```

In your MCP client, use `node` as the command and pass the absolute path to `dist/index.mjs`, then `--db` and the absolute path to `dist/catalog.sqlite`.
