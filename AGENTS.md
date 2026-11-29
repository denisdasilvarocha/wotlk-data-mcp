# wotlk-data-mcp

Offline, read-only MCP server for World of Warcraft 3.3.5a, build 12340. It serves a SQLite catalog over stdio.

## Tech Stack

Node.js 24.12.0 or later, strict TypeScript ESM, Node's built-in SQLite, MCP SDK, and Zod. Use Vite+ (`vp`) with the pnpm version pinned in `package.json`.

## Commands

```sh
vp install      # Install dependencies
vp run build    # Bundle the CLI and restore dist/catalog.sqlite (allow 2.5 GiB)
vp check        # Check formatting, lint, and types
vp test         # Run unit tests
```

## Repository

- `src/index.ts` selects the database and dispatches CLI commands. `src/server.ts` registers MCP tools and validates their arguments.
- `src/query.ts` handles search, detail, relationships, and coverage. `src/storage.ts` owns the SQLite schema and catalog writer.
- `src/import.ts` coordinates the world SQL, client DBC, Lua, and offset importers. Keep record source IDs and locators intact so callers can trace results.

## Conventions

- Use function declarations with explicit return types. Use type-only imports and include `.ts` in relative TypeScript imports.
- Fix lint errors in the code. Keep lint rules enabled and avoid suppressions.
- Keep communication terse. Prefer `vp` for Node.js, `uv` for Python, `brew` for system tools, and `gh` for GitHub.
- Prefer Context7 for library docs, Exa for web search, Firecrawl for scraping and structured web research, and `agent-browser` for website interaction.

## Catalog boundaries

- The build restores the bundled database from the checked-in archive parts and `data/manifest.json`. Use authorized local inputs for custom imports and write the output outside the package. Each import replaces the whole snapshot, so supply every source you want to keep.
- The CLI selects the first available setting in this order: `--db`, `WOTLK_DATA_DB`, an existing user snapshot, then the bundled catalog. Set `WOTLK_DATA_DB="$PWD/dist/catalog.sqlite"` when verifying the bundle. Restart connected clients after replacing a snapshot.
- Regenerate `src/dbc-layouts.json` with `scripts/compile-dbc-layouts.py` using the WoWDBDefs revision pinned in the script. Preserve the attribution in [NOTICE](NOTICE).

## Verification

- Run `vp check` and `vp test` for code changes. Run `vp run test:packed` to build, install the npm tarball in a temporary directory, and exercise the installed server.
- For catalog checks and performance budgets, follow [the benchmark procedure](docs/benchmarks.md). For input formats, source revisions, and query behavior, see [the catalog guide](docs/import.md).
