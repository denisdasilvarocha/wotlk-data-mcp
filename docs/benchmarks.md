# Build 12340 catalog benchmarks

## Reproduce

Run these commands from a source checkout to benchmark the release snapshot without downloading it.

```sh
vp run build
node scripts/restore-catalog.mjs
export WOTLK_DATA_DB="$PWD/dist/catalog.sqlite"
node scripts/verify-catalog.mjs
node scripts/evaluate-catalog.mjs
node scripts/benchmark.mjs --check
```

Pass an optional built CLI path to verify, evaluate or benchmark an installed package. Verification and evaluation require MCP `2026-07-28` over stdio. The evaluator checks discovery, pagination, evidence and tool results. It reports response bytes and latency after two warmup passes and ten measured passes. The benchmark reports machine details, row counts, source revisions and timing distributions.

Run `vp run test:packed` to build, pack, install and exercise the npm tarball in isolation. `npm publish` runs this check before publishing.

To compare name search across two builds, run `node scripts/benchmark-name-search.mjs OLD_CLI UPDATED_CLI dist/catalog.sqlite`. Keep each executable with its matching JavaScript chunks. Both processes use the same database. The script checks result IDs, cursor behavior, missing names and duplicate names, then reports round-trip samples and response sizes for typed, untyped and exact searches.

The benchmark uses seven fresh server processes and the legacy stdio handshake to keep startup comparable with older builds. Startup includes spawn, initialization, tool discovery and a full item lookup. OS file caches stay enabled. Each process cycles through the workloads for 20 warmup rounds and 50 measured rounds. A failed result check ends the run.

| Workload | Request |
| --- | --- |
| Full lookup | `get_record` for item `49623`, Shadowmourne, with `view: "full"` |
| Default compact lookup | `get_record` for the same ID without `view` |
| Filtered search | `search` for epic plate items requiring character level 78 through 80, page limit 20 |
| Untyped substring search | `search` for `Shadowmourne` with `match: "contains"` and no `types` |
| Common material loot | `get_item_sources` for Frostweave Cloth, item `33470`, page limit 5 |

The warm timers measure the MCP round trip and include SDK response parsing. Response sizes count the UTF-8 serialization of the tool result, including text and structured content. The JSON-RPC envelope is excluded. The default page size is 20 and the maximum is 100.

`--check` also caps default compact lookup at 2 ms p95 and 1,024 result bytes, untyped contains at 150 ms p95 and the common-material loot page at 35 ms p95. The historical lookup and filtered-search budgets below still apply.

To compare an FTS5 trigram index with the substring scan, run `node scripts/benchmark-substring.mjs` with the same `WOTLK_DATA_DB`. It reads every 32nd record in name order, builds an in-memory index and checks the ordered first page against the scan. It reports index bytes, build time and SQL latency for each query. It does not change the catalog or measure end-to-end MCP latency.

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

`get_coverage` with `includeSources: true` returns a page of inputs, row counts and skip reasons. Follow `nextCursor` to read the complete inventory.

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

## Compact defaults and acquisition lookup

Measured on November 29, 2026 with the bundled catalog, an Apple M5 Pro and Node.js 26.13.1. The rebuilt CLI passed the extended budgets. Startup p95 was 80.02 ms across seven fresh processes. Warm p95 values across 350 samples per workload were 0.40 ms for full lookup, 0.21 ms for default compact lookup, 9.11 ms for filtered search, 73.91 ms for untyped contains and 13.49 ms for the five-source Frostweave Cloth page.

In a separate comparison, both builds queried the same database. Ten alternating warm requests per build returned the same ordered identities. Median untyped search was 72.64 ms before and 73.05 ms after. Median Frostweave Cloth lookup was 13.12 ms before and 13.03 ms after. The ranges overlapped for both workloads. The change reduces response size and lookup steps, not the cost of the underlying name scan.

| Response text, `o200k_base` tokens        |         Previous build |              Rebuilt |
| ----------------------------------------- | ---------------------: | -------------------: |
| Shadowmourne, default view                |                  1,124 |                   86 |
| Shadowmourne, explicit full view          |                  1,124 |                1,124 |
| Default coverage overview                 |                  3,851 |                   60 |
| Unscoped source inventory, first response | 70,617 for 456 sources | 2,800 for 20 sources |
| Item-only source inventory                |                    185 |                  185 |

The inventory comparison measures one response, not the cost of downloading all pages. Catalog acceptance checked the complete paginated ID list against SQLite.

The same model answered one player question three times per build over stdio: who sells Recipe: Westfall Stew, where the seller is and whether the recipe drops. All six answers identified item 728, seller 340, the estimated Stormwind coordinates and the lack of recorded loot evidence. Median tool calls fell from five to four. Median tool-result text fell from 2,343 to 782 tokens, excluding discovery, prompts and answers. This is one workflow, not a general accuracy rate. The executable evaluator separately passed 37 scenarios with ten measured repetitions each.

The substring prototype sampled 62,364 records across 279 types. Its trigram index added 6,483,968 bytes to the sample. Ten alternating warm trials agreed on ordered results. For `king's`, the scan and index medians were 2.067 ms and 0.158 ms. For `the`, they were 0.011 ms and 1.054 ms. The bundled catalog retains the scan; the index cost does not benefit every query.

## Player workflows

`node scripts/evaluate-catalog.mjs` now times 42 checked requests. Five exercise crafted plate leggings, a 15-bar bronze order, a two-item hood trade-in and both ten-player Ramaladni’s Blade chest variants. Separate acceptance checks cover pagination, ambiguous recipes, missing items and a transport spawn without a matching difficulty record.

On the same build-12340 snapshot, independent agents answered 22 questions using only MCP. Sixteen had an original-server comparison. Twelve were questions from the previous run; four were fresh questions answered on both versions. The remaining six tested only the rebuilt server.

| Matched questions | Original calls | Rebuilt calls | Original result tokens | Rebuilt result tokens |
| --- | --: | --: | --: | --: |
| Previous 12 | 94 | 61 | 53,909 | 34,526 |
| Four fresh questions | 56 | 19 | 34,350 | 5,042 |

Token counts use `o200k_base` on tool-result text once per call, including duplicate and rejected calls. They exclude discovery, prompts and answers. Discovery grew from 1,755 to 2,070 tokens. Exact-text replay alternated the two built CLIs against the same SQLite file for seven measured rounds after two warmups. The cloth-boots workflow fell from 6.64 ms to 1.03 ms median and returned both item and spell locators in one call. These are warm MCP round trips, not model response times.

The rebuilt agents gave the expected gameplay facts for all ten fresh questions. One described the correct 20-crystal Eternal Fire total as an estimate rather than a documented conversion. Not all routes improved: the first Frostweave Bag agent bypassed the planner, and the Lua return-value agent requested the full coverage inventory. The comparison is one agent path per question and build, not an accuracy rate or a model-independent speedup.

The original test console printed discovery on one line, which the terminal could truncate. With the entire tool list visible, four questions were repeated separately on both versions: two Frostweave Bags, `AbandonQuest`, the Sanctified Bloodmage Hood trade-in and the Runed Cardinal Ruby design. All eight answers gave the requested facts. Calls fell from 37 to 14 and result tokens from 23,059 to 9,092. The rebuilt agent used the planner for the bags and went directly to the two Lua function records. These repeats are not included in the table above.
