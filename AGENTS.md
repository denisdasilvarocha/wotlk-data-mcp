# Repository Guidelines

This TypeScript CLI serves a read-only World of Warcraft 3.3.5a (build 12340) SQLite catalog over MCP stdio.

## Project Structure

- `src/index.ts` handles CLI arguments and database selection. `src/server.ts` registers and validates MCP tools.
- `src/query.ts` handles catalog queries, `src/storage.ts` owns the schema, and `src/import.ts` coordinates the world SQL, client DBC, Lua, and offset importers. Preserve source IDs and locators so users can trace results.
- `tests/` contains Vitest suites and standalone smoke scripts. `data/` holds the catalog manifest and compressed snapshot parts. `scripts/` contains catalog utilities. `docs/offsets/` documents client offsets.

## Build and Development

Use Node.js 24.12.0 or later and Vite+ (`vp`), which uses the pnpm version pinned in `package.json`.

```sh
vp install                                     # Install dependencies
vp run build                                   # Bundle the CLI into dist/index.mjs
vp run dev                                     # Rebuild on changes
node dist/index.mjs --db /path/to/12340.sqlite  # Serve a local snapshot over stdio
vp check                                       # Check formatting, lint, and types
vp test                                        # Run the test suite
```

After building, run `node scripts/restore-catalog.mjs` to verify the archived parts and reconstruct `dist/catalog.sqlite`. The `import` command replaces the entire snapshot, so supply every input you want to retain.

## Style and Testing

Use strict TypeScript ESM, two spaces, single quotes, and no semicolons. Use kebab-case filenames, function declarations with explicit return types, `import type` for types, and `.ts` extensions on relative TypeScript imports. Oxfmt and Oxlint settings live in `vite.config.ts`. Fix lint errors in the code and keep the configured rules enabled.

Name Vitest suites `tests/<module>.test.ts` and import test helpers from `vite-plus/test`. Use in-memory SQLite fixtures for query tests. Run a focused suite with `vp test tests/query.test.ts`. CI runs the checks, full suite, and CLI build on pull requests.

## Commits and Pull Requests

Follow the scoped Conventional Commit pattern in Git history, such as `feat(query): support vendor sale paging`. In pull requests, summarize behavior changes, link related issues when available, and report the checks you ran.
