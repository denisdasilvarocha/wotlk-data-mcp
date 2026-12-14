# Catalog benchmark

## Search, startup and compact pages compared with db118c2

The CLI now checks exact names with one or two apostrophes using three or nine indexed keys. This covers straight and curly apostrophes in any combination. Broader apostrophe patterns use the name index to find a page before loading the records. The same snapshot and cursors work across both builds.

| Metric                                          |           db118c2 |          Updated |
| ----------------------------------------------- | ----------------: | ---------------: |
| Exact `B'naar Console Transcription`, median ms |            26.895 |            0.484 |
| Exact `A'dal's Gift`, median ms                 |            13.213 |            0.579 |
| Sustained distinct item names and IDs, calls/s  |            11,332 |           16,384 |
| Sustained repeated mix, calls/s                 |            29,646 |           29,905 |
| Five cached items in one batch, p50 / p95 ms    |     0.059 / 0.071 |    0.060 / 0.071 |
| Five cached items in separate calls, p50 ms     |             0.247 |            0.248 |
| Startup through discovery, p50 / p95 ms         | 132.591 / 143.977 | 99.240 / 106.557 |
| Server RSS at discovery / peak, MiB             |          92 / 134 |         80 / 126 |
| First pass, p50 / p95 ms                        |     1.208 / 3.794 |    1.182 / 3.829 |
| Repeated mix, p50 / p95 ms                      |     0.090 / 0.175 |    0.086 / 0.182 |

Medians of seven alternating pairs on the shipped catalog with warm OS caches, Apple M5 Pro, macOS arm64, Node 26.15.0, SQLite 3.54.1 and MCP SDK 2.5.0 (2026-12-14). Timings include local MCP over stdio. The 50-round [standard benchmark](../scripts/benchmark/run.mjs) measures discovery in ten fresh processes, 160 first-pass requests after discovery, 800 repeated requests on the first process and its peak RSS. The first-pass mix excludes the expensive apostrophe cases.

The [sustained benchmark](../scripts/benchmark/sustained.mjs) measures exact names in a separate process. After warm-up it sends 2,400 distinct requests, then 5,600 repeated requests, eight at a time. It compares five sequential calls with one batch across 100 pairs.

The standard benchmark's shorter samples were slower on this branch (16,542 → 16,006 distinct calls/s and 27,423 → 25,267 repeated calls/s). Its 100 distinct requests miss the slow cases. Increasing `--rounds` changes the names tested. With 100 rounds, the 200 distinct requests include both A'dal names and throughput rose from 4,783 to 15,486 calls/s.

Bundling and minifying the CLI eliminated five separately installed packages. A clean production install used about 1 MiB across 17 files, down from 24 MiB across 1,710 files. The npm tarball itself grew from about 86 to 258 kB. These sizes exclude the database.

### Response tokens for the same rows

| Page                       | Brief | Compact |
| -------------------------- | ----: | ------: |
| NPC 340 stock              |   743 |     427 |
| Linen Cloth incoming links | 1,205 |     910 |
| Linen Cloth loot           | 1,671 |     822 |
| Item 728 vendor            |    98 |     107 |
| Entire 16-case mix         | 6,060 |   4,609 |

`--compact` selects `view:"compact"` for links and sources. It keeps the same 20-row limits, order, cursors and evidence. Table headers add overhead on single rows. The [packed CLI checks](../tests/agent-views.mjs) expand compact tables and compare them with brief responses. Default brief responses are unchanged. The updated tool description adds one token, bringing definitions and instructions to 744 tokens. Counts use `o200k_base` on response text once, excluding request arguments and client formatting.

## Earlier comparison of db118c2 with 821fc6f

First-pass p95 fell **60%** and throughput for distinct items rose **61%**. Startup took longer at the median, repeated throughput fell and peak server memory changed little.

These are medians of seven paired runs on the shipped build 12340 snapshot, alternating which CLI ran first. Both used the same [stdio harness](../scripts/benchmark/run.mjs) on an Apple M5 Pro, macOS arm64, Node 26.15.0 and SQLite 3.54.1 with warm OS caches (2026-12-14).

| Metric                                      |           821fc6f |           Updated |
| ------------------------------------------- | ----------------: | ----------------: |
| Launch through tool discovery, p50 / p95 ms | 154.617 / 240.865 | 162.857 / 219.548 |
| First pass, p50 / p95 ms                    |    2.300 / 12.135 |     1.801 / 4.818 |
| Repeated mix, p50 / p95 ms                  |     0.142 / 0.364 |     0.129 / 0.353 |
| Repeated mix, calls/s                       |            18,071 |            16,577 |
| Distinct item names and IDs, calls/s        |             7,967 |            12,790 |
| Server RSS at discovery / peak, MiB         |          91 / 132 |          93 / 133 |

Each run measured ten new processes. First-pass percentiles pool the 16 ordered requests across all ten processes, excluding discovery. The first process then supplied 800 sequential repeats, throughput in groups of eight (160 repeats and 100 distinct requests), and peak RSS from `process.resourceUsage().maxRSS` at exit. Short throughput samples vary. A separate five-run check with 5,600 repeated calls per run measured 28,746 → 28,433 calls/s.

Each cache miss now uses one read transaction. Search selects fewer columns and filters typed substring candidates before joining. The server reuses the domain inventory of a verified read-only catalog. Loot traversal starts with a bounded page and retries without the bound if the page may be incomplete. First-pass medians fell from 8.09 to 3.80 ms for all-type search, 3.07 to 0.67 ms for coverage and 11.30 to 4.91 ms for Linen Cloth loot. Initializing the name collator at module load moves some work into startup.

The [comparison](../scripts/benchmark/compare.mjs) matched tool definitions, instructions and 188 responses, including repeats, errors, source evidence and cursors. Token counts were unchanged. The legacy comparison matched 37 detailed responses.

### Restore and development

Streaming the verified parts reduced median peak restore RSS from 234 to 153 MiB. Reading each part for verification before streaming it increased median time from 1.76 to 2.00 s (three runs per build, macOS `/usr/bin/time -lp`). Both produced identical database bytes. Routine CI now omits the five archive parts, about 221 MiB. Release jobs still use them.

| Metric | 821fc6f | Updated |
| --- | --: | --: |
| Check / test / build, ms | 421 / 707 / 182 | 416 / 654 / 181 |
| Tests with pinned Lua inputs | 135 | 142 |
| Duplicate lines in source, tests and scripts (jscpd defaults) | 25 | 0 |
| Largest TypeScript source file, lines | 1,220 | 189 |
| Maximum cyclomatic complexity (Lizard) | 48 | 28 |
| Functions above complexity 15 | 25 | 18 |
| TypeScript source lines | 9,517 | 9,952 |
| Combined bundled modules, kB | 294.30 | 297.46 |

Command times are medians of seven alternating pairs after one warm-up. Splitting large modules and adding query optimizations increased source size. Both detected duplicate blocks were in tests. Import checks used fixtures and replayed catalog records. A complete rebuild from the original SQL and DBC inputs remains unverified.

## Earlier comparison with 28663d9

On the shipped catalog, the first spell substring search for `ing` was **55× faster**. Repeating the 16 requests with eight in flight delivered **254×** the throughput. These gains depend on query shape and repetition. Distinct item names and IDs gained **10%** throughput. Memory use rose slightly.

Compared commit `28663d9` with the batched CLI on Apple M5 Pro, macOS arm64, Node 26.15.0, SQLite 3.54.1 and MCP TypeScript SDK 2.4.0 over stdio (2026-07-28). The database has 1,996,325 records, 3,201,826 links, 452 sources and 397 source assignments in 2,740,666,368 bytes. No catalog rebuild or download was timed.

| Metric | Before | After |
| --- | --: | --: |
| Launch through tool discovery, p50 / p95 ms | 133.76 / 139.44 | 115.73 / 124.12 |
| Server RSS at discovery / after workload, MiB | 85 / 127 | 87 / 131 |
| Repeated mix, calls/s | 107 | 27,223 |
| Distinct item names and IDs, calls/s | 13,167 | 14,549 |
| Tool definitions, tokens | 1,716 | 712 |
| Server instructions, tokens | 61 | 31 |
| Mean response, tokens | 923 | 379 |
| Rank 1 Fireball effects and GetSpellInfo signature, calls / response tokens | 3 / 433 | 1 / 150 |
| Five known item IDs, calls / response tokens | 5 / 428 | 1 / 323 |

The [workload](../scripts/benchmark/workload.mjs) measures each operation through an SDK client. Startup covers ten fresh processes with local files and warm OS caches. First pass is the median first execution of each case per process, in table order. Only the first item lookup includes initial tool-call setup. Repeated timings use 50 sequential rounds after one pass. Each repeat on the new server hits its result cache. The last two rows use 50 different inputs each. Throughput uses groups of eight simultaneous calls, 160 repeated and 100 additional distinct requests. The two RSS samples come from `ps` on one process. Peak memory may be higher.

| Operation | Before p50 / p95 ms | After p50 / p95 ms | First pass p50 ms | Response tokens |
| --- | --: | --: | --: | --: |
| Record · item 49623 | 0.192 / 0.248 | 0.085 / 0.187 | 1.779 → 2.692 | 86 → 69 |
| Record · spell 133 effects | 0.264 / 0.350 | 0.091 / 0.142 | 0.848 → 0.608 | 192 → 70 |
| Record · GetSpellInfo | 0.222 / 0.296 | 0.081 / 0.168 | 0.422 → 0.438 | 161 → 94 |
| Search · exact Shadowmourne | 0.225 / 0.310 | 0.082 / 0.165 | 1.022 → 1.073 | 69 → 29 |
| Search · Kendor prefix | 0.214 / 0.275 | 0.087 / 0.167 | 0.478 → 0.461 | 73 → 24 |
| Search · spell contains bolt | 8.660 / 9.506 | 0.091 / 0.154 | 9.436 → 1.247 | 778 → 404 |
| Search · spell contains ing | 116.299 / 119.251 | 0.089 / 0.159 | 116.669 → 2.126 | 856 → 486 |
| Search · Shadowmorne typo | 2.582 / 2.772 | 0.081 / 0.152 | 3.520 → 1.413 | 46 → 31 |
| Search · all types | 2.841 / 3.011 | 0.094 / 0.197 | 7.268 → 6.846 | 892 → 468 |
| Links · NPC 340 stock | 0.873 / 1.185 | 0.095 / 0.225 | 2.158 → 1.755 | 2,271 → 743 |
| Links · Linen Cloth incoming | 5.328 / 5.533 | 0.103 / 0.179 | 5.454 → 3.125 | 2,522 → 1,205 |
| Coverage · all domains | 1.833 / 2.063 | 0.090 / 0.162 | 2.175 → 2.178 | 60 → 64 |
| Sources · Linen Cloth loot | 7.876 / 8.272 | 0.110 / 0.237 | 8.624 → 8.856 | 3,559 → 1,671 |
| Sources · item 728 vendors | 1.184 / 1.617 | 0.089 / 0.164 | 2.154 → 0.722 | 488 → 98 |
| Materials · 15 Bronze Bars | 0.626 / 0.787 | 0.083 / 0.171 | 1.181 → 1.149 | 590 → 247 |
| Lessons · Smelt | 0.991 / 1.147 | 0.087 / 0.171 | 1.401 → 1.269 | 2,125 → 357 |
| New exact item name | 0.127 / 0.201 | 0.119 / 0.242 | — | — |
| New item ID | 0.099 / 0.182 | 0.093 / 0.141 | — | — |

Tokens use `o200k_base` on the serialized tools array and each text response once. Clients may format schemas differently or expose the structured copy too. Counts exclude request arguments. Broad pages use the same 20-row limit on both builds. Old spell and Lua requests use `facts`. New calls use brief projections. Detailed views remain available. The [comparison script](../scripts/benchmark/compare.mjs) checked 37 detailed responses including cursors for exact equality. Task counts are scripted workflows, independent of model behavior. The spell task assumes the caller knows the Lua symbol and needs the spell ID, effects and signature.

### Changes and query plans

- **Search.** SQLite already used `SEARCH records USING COVERING INDEX records_by_type_name` for exact names. For substring candidates, `EXPLAIN QUERY PLAN` showed `SCAN c VIRTUAL TABLE INDEX 0:M3`, a record primary-key lookup and `USE TEMP B-TREE FOR ORDER BY`. Ordering by FTS rowid gives `INDEX 64:M3` and removes the candidate sort. Only the limited page is sorted for presentation. All 1,996,325 shipped rowids matched the order of normalized name, type and ID. New imports specify that order explicitly. Catalogs without FTS still use the scan path.
- **Other queries.** Skip the ID branch when the ID index has no match. Check spelling distance before fetching candidate records. Page links before joining records and skip vendor locations in brief and overview views. Recursive loot still uses `links_to` seeks and a temporary sort over owner paths. Linen Cloth remains the slowest first-pass case.
- **Runtime.** Reuse the read-only connection and up to 32 prepared statements per database for frequent SQL shapes. Enable Node's module compile cache when serving. Cache up to 256 operation results per server, bounded by 2 MiB of serialized keys and values and 64 KiB per entry. Heap overhead is additional. Restart after replacing a snapshot.
- **Tokens and calls.** One tool shares the request schema across seven operations. Brief views preserve warnings, status and cursors. Records can include readable [spell schools and item quality](https://github.com/TrinityCore/TrinityCore/blob/3.3.5/src/server/shared/SharedDefines.h), spell effects and Lua signatures. Project selected fields or batch up to 20 requests.

### Tradeoffs

- A large memory map cut a separate 15-operation database loop from 42.5 to 26.1 ms, but raised RSS from 104 to 191 MiB. A 16 MiB SQLite page cache took 34.0 ms at 121 MiB. Kept the defaults.
- Bundling runtime dependencies changed discovery from about 140 to 133 ms and increased the build from 293 kB to 1.22 MB. Node's compile cache produced the larger startup improvement without bundling.
- Considered WAL, extra indexes, materialized joins and worker connections. The snapshot has no concurrent writes, the measured joins already use indexes, and extra databases or workers would increase storage or memory. Preserved cursor paging and the existing archive. Concurrent calls still share one synchronous SQLite connection.

## Reproduce

Use Node 24.12+ with Vite+, `ps` and `uv`. The benchmark runs Python tiktoken 0.14.0 through `uv`. The first run may download the tokenizer and encoding. Run from the repository root with a local catalog. Build the old CLI in a separate checkout with its own dependencies for comparison.

```sh
vp install
vp run build
node scripts/restore-catalog.mjs
node scripts/benchmark/run.mjs --cli /path/to/old/dist/index.mjs
vp run benchmark
node scripts/benchmark/run.mjs --compact
node scripts/benchmark/sustained.mjs --cli /path/to/old/dist/index.mjs
node scripts/benchmark/sustained.mjs
node scripts/benchmark/plans.mjs
node scripts/benchmark/compare.mjs /path/to/old/dist/index.mjs
WOTLK_DATA_DB=dist/catalog.sqlite node scripts/verify-catalog.mjs
node tests/packed.mjs
vp check
WOTLK_LUA_TEST_DIR=/path/to/lua vp test
vpx jscpd@5.4.3 src tests scripts
uvx lizard --csv src
find src -name '*.ts' -print0 | xargs -0 wc -l
```

Use the [pinned CI inputs](../.github/workflows/ci.yml) for Lua tests. Set `WOTLK_DATA_DB` for an alternate snapshot and pass `--rounds 100` to the benchmark to increase the sample count. Workloads expect the complete build 12340 catalog.
