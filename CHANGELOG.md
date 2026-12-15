# Changelog

## [1.1.0](https://github.com/denisdasilvarocha/wotlk-data-mcp/compare/v1.0.0...v1.1.0) (2026-12-15)


### Features

* **server:** guide agents with clearer lookup descriptions ([#12](https://github.com/denisdasilvarocha/wotlk-data-mcp/issues/12)) ([c82d289](https://github.com/denisdasilvarocha/wotlk-data-mcp/commit/c82d2899d76a78921f11a24d4b4ecd5c8e1a8e09))

## [1.0.0](https://github.com/denisdasilvarocha/wotlk-data-mcp/compare/v0.2.0...v1.0.0) (2026-12-14)

### ⚠ BREAKING CHANGES

- **mcp:** Send operations in the requests array of lookup and read the results array. Use explicit views for previous payloads and limit 20 for the previous page size.

### Features

- **mcp:** add concise agent views and speed up catalog lookups ([#7](https://github.com/denisdasilvarocha/wotlk-data-mcp/issues/7)) ([28663d9](https://github.com/denisdasilvarocha/wotlk-data-mcp/commit/28663d94ccfa5d98e96b5bda284132b3a60e67f7))
- **mcp:** replace seven tools with batched lookup and speed up catalog queries ([#8](https://github.com/denisdasilvarocha/wotlk-data-mcp/issues/8)) ([948d244](https://github.com/denisdasilvarocha/wotlk-data-mcp/commit/948d24455c9bb54d95d0f242cbb3882fed299822))

### Bug Fixes

- **cache:** verify and repair managed catalog downloads ([f20283b](https://github.com/denisdasilvarocha/wotlk-data-mcp/commit/f20283b3ae02773bd57850f2b8bf196fd8acb5be))
- **dbc:** link references to item class zero ([1befb48](https://github.com/denisdasilvarocha/wotlk-data-mcp/commit/1befb48af4ceb368ef17f14a352c4adc1d6ae397))
- **offsets:** flag absent and uncertain client symbols ([63c97df](https://github.com/denisdasilvarocha/wotlk-data-mcp/commit/63c97dfd217ee695fb0ef3e0965486d81d159ad8))
- **query:** resolve vendor stock routes and item transformations ([9f8544c](https://github.com/denisdasilvarocha/wotlk-data-mcp/commit/9f8544ca3a8da556cfc452e72c2448dc005079a3))
- **trainers:** distinguish teaching effects from spell variants ([d574ee1](https://github.com/denisdasilvarocha/wotlk-data-mcp/commit/d574ee17987a89d006ac0245dd471f9c2b672d81))

### Performance Improvements

- **catalog:** speed up lookups and startup, add compact response tables ([#10](https://github.com/denisdasilvarocha/wotlk-data-mcp/issues/10)) ([dfe8588](https://github.com/denisdasilvarocha/wotlk-data-mcp/commit/dfe858885783c59f4934246e28935f797ca4835d))
- **locations:** reuse map bounds for spawn projections ([6aa2323](https://github.com/denisdasilvarocha/wotlk-data-mcp/commit/6aa232344c6223829ccfbd5cdda1d3aa35d3f702))
- **search:** index substring lookups in the bundled catalog ([d8f08c1](https://github.com/denisdasilvarocha/wotlk-data-mcp/commit/d8f08c18dddb0478bd28a7ff36d67a95e894be7e))

## [0.2.0](https://github.com/denisdasilvarocha/wotlk-data-mcp/compare/v0.1.0...v0.2.0) (2026-12-01)

### Features

- **catalog:** include all documented client offsets ([869c43a](https://github.com/denisdasilvarocha/wotlk-data-mcp/commit/869c43a9f2b87fd24967f135f234ea92ac71476b))

## [0.1.0]

- Add a read-only MCP server for original World of Warcraft: Wrath of the Lich King (3.3.5a, build 12340).
- Look up items, loot sources, quests, vendors, trainer spells, crafting materials, and Lua API functions and events with source references.
- Use a local SQLite snapshot or download and verify the matching catalog on the first lookup. Later lookups can run offline.
