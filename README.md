# wotlk-data-mcp

[![npm version](https://img.shields.io/npm/v/wotlk-data-mcp?logo=npm)](https://www.npmjs.com/package/wotlk-data-mcp) [![npm downloads](https://img.shields.io/npm/dm/wotlk-data-mcp?logo=npm)](https://www.npmjs.com/package/wotlk-data-mcp) [![CI](https://img.shields.io/github/actions/workflow/status/denisdasilvarocha/wotlk-data-mcp/ci.yml?branch=main&logo=github&label=CI)](https://github.com/denisdasilvarocha/wotlk-data-mcp/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/npm/l/wotlk-data-mcp)](package.json) [![Node.js](https://img.shields.io/node/v/wotlk-data-mcp?logo=node.js&logoColor=white)](https://nodejs.org) [![MCP](https://img.shields.io/badge/MCP-stdio-blueviolet)](https://modelcontextprotocol.io) [![WoW 3.3.5a](<https://img.shields.io/badge/WoW-3.3.5a%20(12340)-1f6feb>)](#whats-in-the-catalog)

A read-only [Model Context Protocol](https://modelcontextprotocol.io) server that gives your AI agent a complete, citable reference for **World of Warcraft: Wrath of the Lich King 3.3.5a (build 12340)**.

Ask your agent where an item drops, which vendor sells it, what a quest rewards, what a spell rank does, what a crafting tree costs, which trainer teaches a lesson, or what a Lua API returns. Every answer includes the source table and a row locator, so you can trace it back to the original data.

Built for private server players, server developers (TrinityCore and AzerothCore) and addon authors.

## What you can look up

Results use the original game IDs (item entry, spell ID, NPC entry, quest ID, map ID), so you can paste them into GM commands, SQL and addon code.

- **Items:** 38,607 items, 509 item sets, random properties and suffixes, gems, enchants, glyphs, currencies and extended costs
- **Spells:** 49,839 client spells, 4,511 server spells, ranks, effects, durations, ranges, procs, coefficients and stacking rules
- **Classes and talents:** classes, races, 892 talents, skills, recipes, trainers and 6,416 trainer lessons, and titles
- **NPCs:** 29,923 NPCs, 151,815 spawns, equipment, dialogue, resistances, creature families and waypoint paths
- **Objects:** 21,573 game objects, 94,992 spawns, locks, spell focus objects and transports
- **Loot and vendors:** 13,200 loot tables, 365,033 loot entries, 37,488 vendor stock entries and crafting procs
- **Quests:** 9,464 quests with prerequisites, objectives, rewards, dialogue, map POIs and quest pools
- **Achievements:** 1,817 achievements with categories, 7,655 criteria and rewards
- **World:** maps, difficulties, zones and areas, instances, dungeon encounters, battlegrounds, area triggers, graveyards, flight paths and weather
- **Factions and events:** factions, faction templates, reputation from kills, world events and holidays
- **Mounts, companions and vehicles:** 396 mounts, 245 companions, hunter pets, vehicles and their seats
- **Characters:** starting gear, spells and action bars, base stats by level, and experience per level
- **Text:** broadcast text, gossip, readable pages, mail templates and conditions
- **Lua API:** 2,137 functions, 558 events, 38 widget types and 3,358 widget methods
- **Client offsets:** 788 Windows x86 memory offsets

## Features

- **One batched `lookup` tool.** Up to 20 operations per call, run in order and returned together.
- **About 2 million records and 3.2 million relationships.** Covers 345 record types merged from the server world database, 246 client DBC tables, Lua API documentation and client offsets.
- **Answers you can verify.** Each record carries its `source` and `locator` (for example `npc_vendor[entry=16631,item=2589,ExtendedCost=0]`). `unknown` means there is no evidence, not that something does not exist.
- **Gameplay helpers.** Item sources (loot, vendor, craft, quest), full crafting material trees with shopping lists, trainer lessons and relationship graphs.
- **Token-efficient views.** Brief by default, with `compact` tables, `detail` evidence and `facts` or `full` records when you need them.
- **Fast and local.** The catalog is a read-only SQLite file served over stdio, with lookups that typically take about a millisecond.
- **Zero setup.** On the first query, the server downloads and verifies the catalog (about 2.7 GB uncompressed) from GitHub Releases.

## Requirements

- Node.js **24.12.0** or later (the server uses the built-in `node:sqlite`)
- About 3 GB of free disk space for the catalog

## Install

Every client runs the same command: `npx -y wotlk-data-mcp`.

### Claude Code

```sh
claude mcp add wotlk-data -- npx -y wotlk-data-mcp
```

Add `--scope user` to make it available in every project.

### Codex

```sh
codex mcp add wotlk-data -- npx -y wotlk-data-mcp
```

Or add it to `~/.codex/config.toml`:

```toml
[mcp_servers.wotlk-data]
command = "npx"
args = ["-y", "wotlk-data-mcp"]
```

### OpenClaw

```sh
openclaw mcp add wotlk-data --command npx --arg -y --arg wotlk-data-mcp
```

Stop the Gateway first, or pass `--no-probe` while it runs.

### Hermes Agent

```sh
hermes mcp add wotlk-data --command npx --args -y wotlk-data-mcp
```

Or add it to `~/.hermes/config.yaml`:

```yaml
mcp_servers:
  wotlk-data:
    command: 'npx'
    args: ['-y', 'wotlk-data-mcp']
```

### Pi

```sh
pi mcp add wotlk-data -- npx -y wotlk-data-mcp
```

Add `-l` to save it in the project's `.pi/mcp.json`, then run `/reload` in any open session.

### GitHub Copilot

Copilot CLI:

```sh
copilot mcp add wotlk-data -- npx -y wotlk-data-mcp
```

VS Code:

```sh
code --add-mcp '{"name":"wotlk-data","type":"stdio","command":"npx","args":["-y","wotlk-data-mcp"]}'
```

### OpenCode

```sh
opencode mcp add wotlk-data -- npx -y wotlk-data-mcp
```

Or add it to `opencode.json`:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "servers": {
      "wotlk-data": {
        "type": "local",
        "command": ["npx", "-y", "wotlk-data-mcp"]
      }
    }
  }
}
```

### Generic `mcpServers` JSON

Claude Desktop, Cursor, Windsurf and most other clients accept this format:

```json
{
  "mcpServers": {
    "wotlk-data": {
      "command": "npx",
      "args": ["-y", "wotlk-data-mcp"]
    }
  }
}
```

To use your own catalog, add `"env": { "WOTLK_DATA_DB": "/path/to/12340.sqlite" }` or append `--db /path/to/12340.sqlite` to `args`.

## Usage

Ask your agent in plain language:

- "Where does Frostweave Cloth drop, and which vendors sell it?"
- "Which materials do I need for 5 Heavy Frostweave Bandages? Give me a shopping list."
- "What does rank 3 of Frostbolt do, and which trainer teaches it?"
- "Which quests start from NPC 16631?"
- "What does `GetItemInfo` return? Show me the `UNIT_HEALTH` event payload."
- "Which client offsets cover the object manager?"

### The `lookup` tool

The server exposes one tool, `lookup`, which takes a `requests` array of 1 to 20 operations:

| Operation | Purpose | Key arguments |
| --- | --- | --- |
| `search` | Find records by name, optionally filtered by type and filters | `query`, `types`, `match`, `filters` |
| `record` | Read one record | `type`, `id`, `fields` |
| `links` | Follow relationships (drops, sells, rewards, teaches, and more) | `type`, `id`, `direction`, `relation` |
| `sources` | Show how to obtain an item: loot, vendor, craft or quest | `id` (item), `method` |
| `materials` | Expand a crafting tree into base materials and a shopping list | `id` (item), `quantity`, `recipeChoices`, `buyItemIds` |
| `lessons` | List the spells that a trainer NPC teaches | `id` (NPC), `query` |
| `coverage` | Report which sources and domains the catalog includes | `types`, `includeSources` |

Search filters: `quality`, `armorSubclass`, `inventoryType`, `acquisitionMethod`, `minRequiredLevel`, `maxRequiredLevel`, `minItemLevel`, `maxItemLevel`, `spellRank` and `subsystem`. Results are paged 10 at a time through `nextCursor`.

Views: `brief` (default), `compact`, `detail`, `facts`, `full`, `list`, `summary` and `shopping`. Which views apply depends on the operation.

Example request:

```json
{
  "requests": [
    { "op": "search", "types": ["item"], "query": "Linen Cloth", "match": "exact" },
    { "op": "sources", "id": "2589", "method": "vendor", "limit": 1 },
    { "op": "search", "types": ["lua-function"], "query": "GetItemInfo", "match": "exact" }
  ]
}
```

Response (abridged):

```json
{
  "results": [
    { "records": [{ "id": "2589", "name": "Linen Cloth", "type": "item", "quality": "normal" }] },
    {
      "item": { "id": "2589", "name": "Linen Cloth" },
      "status": "known",
      "sources": [
        {
          "kind": "vendor",
          "owner": { "type": "npc", "id": "16631", "name": "Andra" },
          "source": "tdb:npc_vendor",
          "locator": "npc_vendor[entry=16631,item=2589,ExtendedCost=0]",
          "moneyCopper": 55
        }
      ]
    },
    {
      "records": [
        {
          "id": "GetItemInfo",
          "type": "lua-function",
          "signature": "name, link, quality, iLevel, reqLevel, class, subclass, maxStack, equipSlot, texture, vendorPrice = GetItemInfo(itemID) ..."
        }
      ]
    }
  ]
}
```

## What's in the catalog

| Source | Contents |
| --- | --- |
| TrinityCore 3.3.5 world database (TDB 335.26091) | Items, NPCs, game objects, spawns, waypoints, loot tables, vendors, trainers, quests and quest POIs, gossip, conditions, world events, spawn pools, SmartAI scripts and player stats |
| Client DBC tables (246, enGB) | Spells and effects, achievements, areas and maps, factions, skills, item display and enchantments, taxi paths, game tables and more |
| Lua API | 2,137 functions, 558 events, 38 widget types and 3,358 widget methods, with FrameXML corroboration |
| Client offsets | 788 Windows x86 offsets for objects, units, spells, Lua, UI, networking, movement, caches and Warden ([docs/offsets](docs/offsets)) |

Run `{ "op": "coverage" }` to list every record type and source.

## Configuration

The server picks a catalog in this order:

1. `--db /path/to/12340.sqlite`
2. The `WOTLK_DATA_DB` environment variable
3. `$XDG_DATA_HOME/wotlk-data-mcp/12340.sqlite` (default `~/.local/share/wotlk-data-mcp/12340.sqlite`)
4. The release catalog, downloaded, checksum-verified and cached on the first query

| Variable                  | Purpose                                                         |
| ------------------------- | --------------------------------------------------------------- |
| `WOTLK_DATA_DB`           | Path to a catalog to serve                                      |
| `XDG_DATA_HOME`           | Base directory for the local and cached catalogs                |
| `WOTLK_DATA_GITHUB_TOKEN` | GitHub token for downloading the catalog from a private release |

## CLI

```sh
npx -y wotlk-data-mcp [--db PATH]   # Serve the catalog over MCP stdio
npx -y wotlk-data-mcp repair        # Verify the cached catalog and redownload it if needed
npx -y wotlk-data-mcp import [--world SQL] [--dbc DIR] [--lua DIR] [--offsets DIR] [--output PATH]
```

`import` rebuilds the whole snapshot from your own sources, such as a customized world database or a different client. It replaces the existing snapshot, so supply every input you want to keep, then restart connected MCP clients.

## Development

```sh
vp install                          # Install dependencies
vp run build                        # Bundle the CLI into dist/index.mjs
node scripts/restore-catalog.mjs    # Rebuild dist/catalog.sqlite from data/ parts
node dist/index.mjs --db dist/catalog.sqlite
vp check                            # Format, lint and type-check
vp test                             # Run the test suite
vp run benchmark                    # Measure latency, throughput, memory and tokens
```

See [AGENTS.md](AGENTS.md) for contributor guidelines and [docs/performance.md](docs/performance.md) for benchmark results.

## License

[MIT](package.json). The DBC layout metadata is adapted from [WoWDBDefs](https://github.com/wowdev/WoWDBDefs) under CC BY-SA 4.0. See [NOTICE](NOTICE) for details.
