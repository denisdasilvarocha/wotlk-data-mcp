# wotlk-data-mcp

An offline MCP reference for addon authors and private-server developers working with World of Warcraft 3.3.5a, build 12340.

The starter database identifies the client build. Import English client tables, the stock TrinityCore world dump, Lua API documentation, or the static offset catalog to answer gameplay and addon questions. Open a record to see its source and locator.

## Installation

Use Node.js 24.12.0 or later. In a source checkout, run:

```sh
vp install
vp run build
node dist/index.mjs --help
```

For an npm release, use `npx -y wotlk-data-mcp`. Installation needs network access. An installed copy answers queries offline.

## Configuration

For a source checkout, replace `/absolute/path/to/dist/index.mjs` with the built file. Register the server with Codex or Claude Code:

```sh
codex mcp add wotlk -- node /absolute/path/to/dist/index.mjs
claude mcp add --transport stdio wotlk -- node /absolute/path/to/dist/index.mjs
```

For Oh My Pi, save the following in `.omp/mcp.json`:

```json
{
  "mcpServers": {
    "wotlk": {
      "type": "stdio",
      "command": "node",
      "args": ["/absolute/path/to/dist/index.mjs"]
    }
  }
}
```

Ask your client to call `get_record` with `{"type":"build","id":"12340"}`. The starter returns **World of Warcraft 3.3.5a**. Use `get_coverage` to see which sources your installation can query.

## Import

Use local inputs you have permission to use. A single command builds a new snapshot. Include every source you want in that snapshot.

```sh
node dist/index.mjs import \
  --world /data/TDB_full_world_335.26091_2026_09_09.sql \
  --dbc /data/english-client-12340 \
  --lua /data/milkyway-codex-mcp/src/data \
  --offsets docs/offsets
```

| Option | Expected input |
| --- | --- |
| `--world` | Extract the stock SQL from [TDB335.26091](https://github.com/TrinityCore/TrinityCore/releases/tag/TDB335.26091). The importer checks the original SQL bytes. |
| `--dbc` | An English build-12340 extraction with `manifest.json` and `DBFilesClient/`. See [client input](docs/import.md). |
| `--lua` | The unchanged `api-functions.json`, `events.json`, and `widgets.json` from the [pinned Lua catalog](https://github.com/suprsokr/milkyway-codex-mcp/tree/7d240972523b4a326409d26b86d30c9bd6cd0a7b/src/data). |
| `--offsets` | A local checkout of the repository’s [Windows x86 Markdown catalog](https://github.com/denisdasilvarocha/woltk-data-mcp/blob/main/docs/offsets/windows-x86.md). |

The default output is `$XDG_DATA_HOME/wotlk-data-mcp/12340.sqlite` or `~/.local/share/wotlk-data-mcp/12340.sqlite`. Use `--output PATH` to select another location outside the package. Set `WOTLK_DATA_DB` or pass `--db PATH` to serve that file. Restart your MCP client after an import. Existing connections keep their original snapshot.

See [queries and source coverage](docs/import.md) and [benchmark results](docs/benchmarks.md).

## Development

```sh
vp check
vp test
vp run test:packed
```
