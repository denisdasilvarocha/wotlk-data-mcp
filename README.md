# wotlk-data-mcp

An offline MCP reference for addon authors and private-server developers working with World of Warcraft 3.3.5a, build 12340.

The SQLite catalog contains 1,995,625 gameplay, addon API, and static reference records and 3,201,817 relationships. Open a record to see its source and locator.

## Installation

Use Node.js 24.12.0 or later and allow 2.5 GiB for the database. From a Git checkout, run:

```sh
vp install
vp run build
node dist/index.mjs --help
```

For an npm release, use `npx -y wotlk-data-mcp`. The npm package does not include the database. On the first query, the server downloads the GitHub release asset named `database`, verifies it, and saves it under `$XDG_DATA_HOME/wotlk-data-mcp/releases/` or `~/.local/share/wotlk-data-mcp/releases/`. Later queries work offline.

For a private repository, set `WOTLK_DATA_GITHUB_TOKEN` in your MCP client's environment. Use a GitHub token with read access to this repository's Contents. If your first query times out, allow more time in your client's tool timeout settings.

To run offline without downloading, set `WOTLK_DATA_DB` or pass `--db PATH` to use an existing catalog. From a checkout, run `node scripts/restore-catalog.mjs` after the build to reconstruct `dist/catalog.sqlite` from the checked-in archive.

## Configuration

The server supports [MCP `2026-07-28`](https://modelcontextprotocol.io/specification/2026-07-28) over stdio. Older MCP clients can use their existing configuration.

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

Ask your client to call `get_record` with `{"type":"item","id":"49623"}`. The default catalog returns **Shadowmourne**. Use `get_coverage` to see which sources your installation can query.

## Import

To use a custom snapshot instead of the default catalog, import local inputs you have permission to use. Include every source you want in the snapshot.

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
