# Changelog

## [0.2.0](https://github.com/denisdasilvarocha/wotlk-data-mcp/compare/v0.1.0...v0.2.0) (2026-12-01)


### Features

* **catalog:** include all documented client offsets ([869c43a](https://github.com/denisdasilvarocha/wotlk-data-mcp/commit/869c43a9f2b87fd24967f135f234ea92ac71476b))

## [0.1.0]

- Add a read-only MCP server for original World of Warcraft: Wrath of the Lich King (3.3.5a, build 12340).
- Look up items, loot sources, quests, vendors, trainer spells, crafting materials, and Lua API functions and events with source references.
- Use a local SQLite snapshot or download and verify the matching catalog on the first lookup. Later lookups can run offline.
