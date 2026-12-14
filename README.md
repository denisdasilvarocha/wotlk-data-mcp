<div align="center">

# Wrath of the Lich King Data MCP

Look up original Wrath of the Lich King game data from your AI assistant.

[![CI](https://img.shields.io/github/actions/workflow/status/denisdasilvarocha/wotlk-data-mcp/ci.yml?branch=main&label=CI)](https://github.com/denisdasilvarocha/wotlk-data-mcp/actions/workflows/ci.yml) [![npm version](https://img.shields.io/npm/v/wotlk-data-mcp)](https://www.npmjs.com/package/wotlk-data-mcp) [![Node.js 24.12.0 or later](https://img.shields.io/badge/Node.js-%E2%89%A524.12.0-339933)](package.json) [![WoW client build 12340](https://img.shields.io/badge/WoW_build-12340-336699)](data/manifest.json) [![Vite+ toolchain](https://img.shields.io/badge/Toolchain-Vite%2B-646CFF)](#development)

</div>

Look up items, quests, spells, world locations, client offsets and Lua APIs in a read-only English-language snapshot for **3.3.5a (build 12340)**.

## What data is included?

The [snapshot in this checkout](data/manifest.json) contains **1,996,325 records across 345 record types** and **3,201,826 relationships**. It combines TrinityCore's TDB335.26091 world data, English (`enGB`) client DBC tables, MilkyWay Lua API documentation, and Windows x86 client references.

- **Items and equipment:** Item stats and requirements, item sets, gems, enchants, random suffixes, currencies, and vendor costs in money, currencies, or trade-in items.
- **Loot and acquisition:** Creature and chest drops, boss and difficulty variants, fishing, pickpocketing, skinning, prospecting, and milling. Also links items to vendors, quest rewards, and crafting recipes.
- **Quests and reputation:** Quest text, objectives, starters and finishers, chains, map points, XP, item and reputation rewards, factions, and reputation from kills.
- **Spells and character progression:** Player and NPC spells, ranks, effects, ranges, durations, proc rules and coefficients; talents, glyphs, classes, races, starting abilities and gear, and level stats.
- **Professions and trainers:** Trainer assignments and lessons, skill lines, recipe reagents, crafted yields, and shopping lists for a requested quantity.
- **NPCs and world objects:** Creature and object templates, spawn locations, waypoints, equipment, dialogue, gossip menus, and interaction conditions.
- **Maps, travel, and events:** Zones and points of interest, flight paths, transports, vehicles, graveyards, mounts, pets, companions, holidays, and event-specific vendor stock.
- **Dungeons, raids, and PvP:** Instance maps and access requirements, encounters, difficulty variants, Dungeon Finder entries and rewards, battleground rules, and arena seasons.
- **Achievements and rewards:** Achievement categories, criteria and conditions, titles, and item or mail rewards where recorded.
- **Client assets and presentation:** Model and display IDs, animations, spell visuals, sounds, music, lighting, and terrain metadata.
- **Addon API:** Lua functions, events, widgets, and methods.
- **Client memory offsets:** 788 documented [Windows x86 build 12340](https://github.com/denisdasilvarocha/wotlk-data-mcp/blob/main/docs/offsets/windows-x86.md) entries, covering object management, spell functions, Lua and FrameScript, client database lookups, UI widgets, movement, networking, and other client subsystems. Search and record lookups flag documented uncertainty and omit addresses for symbols marked absent.

## Installation

Use **Node.js 24.12.0 or later**. Your MCP client must be able to find `node` and `npx` on its `PATH`.

The client setups below run the published [npm package](https://www.npmjs.com/package/wotlk-data-mcp). **The v0.2.0 release** has seven separate tools and its [own snapshot](https://github.com/denisdasilvarocha/wotlk-data-mcp/blob/v0.2.0/data/manifest.json). For batched `lookup` and `repair`, [run this checkout](#run-from-a-checkout).

No global installation is needed. The npm package does not bundle the SQLite catalog: the first lookup downloads the matching compressed snapshot from [GitHub Releases](https://github.com/denisdasilvarocha/wotlk-data-mcp/releases), verifies it, and caches about **3 GB** locally. Later catalog queries run offline. To skip the database download, [use an existing snapshot](#use-a-local-snapshot).

Choose one setup below.

### Claude Code

```sh
claude mcp add --scope user --transport stdio wotlk -- npx -y wotlk-data-mcp
```

### Codex

```sh
codex mcp add wotlk -- npx -y wotlk-data-mcp
```

### Cursor and Grok Build

For the [editor](https://docs.grok.com/build/agents-window/mcp), merge the [generic JSON](#generic-mcpservers-json) into `~/.cursor/mcp.json` (all projects) or `.cursor/mcp.json` (current project). Alternatively, in the [Grok Build terminal](https://docs.grok.com/build/features/mcp-servers), run `grok mcp add wotlk -- npx -y wotlk-data-mcp` and verify with `grok mcp list`.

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

### Batched lookup

**Breaking change in this checkout.** After switching from v0.2.0, refresh tool discovery and replace the seven previous tool names with `lookup`. Pass 1–20 operations in `requests`. Read `results` in request order. An invalid operation fails the batch.

For Fireball rank 1 and the Lua function that accepts its spell ID, send one call.

```json
{
  "requests": [
    {
      "op": "search",
      "types": ["spell"],
      "query": "Fireball",
      "match": "exact",
      "filters": { "spellRank": 1 },
      "fields": ["id", "name", "rank", "effects", "source", "locator"]
    },
    { "op": "record", "type": "lua-function", "id": "GetSpellInfo" }
  ]
}
```

The results include spell `133`, its damage and periodic aura effects, and the documented `GetSpellInfo(id)` signature. To look up multiple IDs, include one `record` request per ID.

| Previous tool | Example entry in `requests` | Optional views in this checkout |
| --- | --- | --- |
| `search` | `{"op":"search","types":["item"],"query":"Shadowmourne","match":"exact"}` | `view:"detail"` |
| `get_record` | `{"op":"record","type":"item","id":"49623","fields":["name","itemLevel"]}` | `view:"compact"`, `"facts"` or `"full"` |
| `get_relationships` | `{"op":"links","type":"npc","id":"340","direction":"outgoing","relation":"sells","view":"compact"}` | `view:"compact"`, `"detail"`, `"list"` or `"summary"` |
| `get_item_sources` | `{"op":"sources","id":"2589","method":"loot","view":"compact"}` | `view:"compact"` or `"detail"` |
| `get_trainer_spells` | `{"op":"lessons","id":"5513","query":"Smelt"}` | `view:"detail"` or `"list"` |
| `get_crafting_materials` | `{"op":"materials","id":"2841","quantity":15}` | `view:"detail"` or `"shopping"` |
| `get_coverage` | `{"op":"coverage","types":["item"]}` | `coverage:"compact"` or `"full"` |

- Brief results are the default. Use `fields` only with brief `search` and `record` operations. Select up to 32 keys, including flattened summary fields. Missing values are omitted. Offset warnings remain visible. Use record `facts` for gameplay or Lua documentation and `full` for raw values.
- Search defaults to substring matching. Use `exact` or `prefix` when possible. Check `suggestions` on misses. A single spell match includes available effects by default. Include `effects` in `fields` for lists or projections.
- Pages default to 10 rows. Set `limit` to 20 for the old page size or up to 100. Pass each `nextCursor` as `cursor` with unchanged filters.
- Use `view:"compact"` for multi-row `links` and `sources` pages. Each table lists shared values in `common`. Read each entry in `rows` in `columns` order. A null cell means no value. Column sets can change between pages. For a single result, brief is usually smaller.
- Compact sources flatten the owner into `ownerType`, `ownerId` and `ownerName`. Direct loot uses `pathSource`, `pathLocator` and an optional `questRequired` flag. Multi-step paths retain their ordered `path` evidence. The unpaged overview is unchanged.
- Sources default to loot. Use `method:"overview"` without paging for one example per method, or `view:"detail"` for seller locations and extended costs. Unknown means the catalog lacks evidence.

### Cache verification

To check the managed download for [this build](#run-from-a-checkout), close connected clients and run `node dist/index.mjs repair` from the repository root. The npm v0.2.0 CLI has no `repair` command.

This verifies the managed cache against the build's checksum and downloads a replacement if needed. For `dist/catalog.sqlite`, rerun `node scripts/restore-catalog.mjs`. Repair leaves local databases selected with `--db` or `WOTLK_DATA_DB` untouched.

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

Run `vp hooks enable` once per clone to enable the pre-commit check on staged files. Verify it with `vp hooks status`.

To include the Lua import test locally, download `api-functions.json`, `events.json` and `widgets.json` from the [pinned MilkyWay data directory](https://github.com/suprsokr/milkyway-codex-mcp/tree/7d240972523b4a326409d26b86d30c9bd6cd0a7b/src/data) into one directory. Run `WOTLK_LUA_TEST_DIR=/path/to/data vp test`. CI downloads the files automatically. The importer verifies their checksums.

### Run from a checkout

The build bundles all runtime dependencies. Run `node scripts/restore-catalog.mjs` to restore the archive parts from the checkout. This writes or replaces `dist/catalog.sqlite` and needs about 3 GB of free space.

In your MCP client, use `node` as the command and pass the absolute path to `dist/index.mjs`, then `--db` and the absolute path to `dist/catalog.sqlite`.

Run `vp run benchmark` after restoring the catalog. See [measurements and query plans](docs/performance.md) for prerequisites, comparison commands and results.
