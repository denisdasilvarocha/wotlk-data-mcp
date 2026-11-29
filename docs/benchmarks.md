# Build 12340 catalog benchmarks

## Reproduce

Run these commands from a source checkout to benchmark the bundled snapshot.

```sh
vp run build
export WOTLK_DATA_DB="$PWD/dist/catalog.sqlite"
node scripts/verify-catalog.mjs
node scripts/benchmark.mjs
node scripts/benchmark.mjs --check
```

Pass an optional path to a built CLI to use an installed npm package. Both scripts launch the CLI over MCP stdio. The benchmark prints machine details, row counts, source revisions, and measurements as JSON.

To compare name search across two builds, run `node scripts/benchmark-name-search.mjs OLD_CLI UPDATED_CLI dist/catalog.sqlite`. Keep each executable with its matching JavaScript chunks. Both processes use the same database. The script checks result IDs, cursor behavior, missing names and duplicate names, then reports round-trip samples and response sizes for typed, untyped and exact searches.

The benchmark uses seven new server processes. Cold startup includes spawn, MCP initialization, tool discovery, and the first successful lookup. OS file caches stay enabled. Each process completes 20 warmup requests per workload and then 50 measured requests per workload. The benchmark alternates the lookup and search requests and validates the results after each response. A failed request ends the run.

| Workload | Request |
| --- | --- |
| Lookup | `get_record` for item `49623`, Shadowmourne |
| Filtered search | `search` for epic plate items requiring character level 78 through 80, page limit 20 |

The warm timers measure the MCP round trip and include SDK response parsing. Response sizes count the UTF-8 serialization of the tool result, including text and structured content. The JSON-RPC envelope is excluded. The default page size is 20 and the maximum is 100.

## Dataset

The snapshot has 1,995,625 records across 345 types and 3,201,817 relationships. The bundled SQLite file is 2,608,693,248 bytes including its distribution metadata.

| Input | Revision and coverage |
| --- | --- |
| TrinityCore world | TDB335.26091 at `fbd20a3cd829617a64c27cdf65ed6cfb5f304a8a`. The manifest accounts for 183 tables and three views. The importer loads 149 sources with 1,588,729 input rows and skips 37 with 1,505,009 input rows. |
| Client DBCs | Original build 12340, enGB. The 245 extracted files match their manifest digests. The importer loads 233 tables with 597,800 input rows and skips 12 with 30,211 rows. The manifest also marks `CharVariations.dbc` absent. |
| WoWDBDefs | `8308f39154b540e71e7e6e896be1ae28261f4e8c` for build-matched client layouts. |
| Milkyway Lua catalog | `7d240972523b4a326409d26b86d30c9bd6cd0a7b`. 2,137 function records, 558 event records, and 38 widget records before method expansion. |
| FrameXML | `9640af74c40affd56fd46d6815917f96fc5c9540`. Evidence for selected Lua claims. |
| Offset catalog | Windows x86 build 12340 Markdown in this repository. |

`get_coverage` with `includeSources: true` lists each input, its row count, and the reason for any skipped or absent table.

## Results and budgets

Measured on November 28, 2026 on an Apple M5 Pro with 18 logical CPUs and 48 GiB of RAM, macOS 27.2.1, and Node.js 26.13.1. The two unprofiled runs began at one-minute load averages of 2.65 and 2.68. All sampled requests succeeded.

| Latency | Samples per run | Second run range | Second run p50 | Second run p95 | P95 budget |
| --- | --: | --: | --: | --: | --: |
| Process startup through first lookup | 7 | 69.45–73.75 ms | 70.97 ms | 73.75 ms | 150 ms |
| Warm lookup | 350 | 0.18–0.52 ms | 0.25 ms | 0.34 ms | 2 ms |
| Warm filtered search | 350 | 7.61–10.60 ms | 8.06 ms | 8.78 ms | 16 ms |

The first run's corresponding p95 values were 74.15 ms, 0.36 ms, and 8.67 ms. The p95 for seven samples is the slowest sample. The budgets allow headroom above both runs on this class of machine.

| Tool result           | Bytes in both runs | Maximum budget |
| --------------------- | -----------------: | -------------: |
| Item detail           |              6,782 |          8,192 |
| 20 filtered summaries |              8,222 |         12,288 |

On November 29, the packaged snapshot passed the same budgets. Its item detail used 6,968 bytes with the updated source attribution.

In a separate CPU profile, the server spent most samples in SQLite-backed search. SQLite used the item filter index and a temporary sort. The filter matched 1,301 of 38,607 items before pagination. CPU profiling was disabled for the reported runs.
