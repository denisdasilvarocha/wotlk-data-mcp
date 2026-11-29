# Query the build 12340 catalog

Use `get_record` when you know the type and ID. The default compact view returns the name, summary, source and locator. Pass `view: "full"` for raw fields, gameplay facts and source revision. `get_coverage` returns domain counts by default. Pass `coverage: "full"` for the type list and source gaps.

## Search

For a known English name, pass `types` and `match: "exact"` to `search`. Use `match: "prefix"` for the start of a name. Use the default `contains` for a substring. Specify a type when possible. Inspect same-name hits for rank, difficulty, hand or faction. For spells, `filters.spellRank` selects the numeric rank. A spelling suggestion is not a match. Pass `nextCursor` back as `cursor` with the same filters to read another page.

| Question | Tool | Arguments |
| --- | --- | --- |
| Which build is installed? | `get_record` | `{"type":"build","id":"12340"}` |
| Which items are named Warglaive of Azzinoth? | `search` | `{"types":["item"],"query":"Warglaive of Azzinoth","match":"exact"}` |
| Which boss drops Last Laugh, and which difficulty owns the loot? | `get_item_sources` | `{"id":"40402"}` |
| Who sells Recipe: Westfall Stew and where? | `get_item_sources` | `{"id":"728","method":"vendor"}` |
| What does the Runed Cardinal Ruby design cost in vendor tokens? | `get_item_sources` | `{"id":"46916","method":"vendor"}` |
| What materials do I need for two Frostweave Bags? | `get_crafting_materials` | `{"id":"41599","quantity":2}` |
| Which crafted epic cloth boots require level 80 and have item level 226? | `search` | `{"filters":{"inventoryType":8,"acquisitionMethod":"craft","quality":4,"armorSubclass":1,"minRequiredLevel":80,"maxRequiredLevel":80,"minItemLevel":226,"maxItemLevel":226}}` |
| Which sources does the catalog know for the recipe? | `get_item_sources` | `{"id":"728","method":"all"}` |
| Does Gelman Stonehand teach Smelt Silver? | `get_trainer_spells` | `{"id":"5513","query":"Smelt Silver"}` |
| How much reputation does The Light of Dawn award? | `get_record` | `{"type":"quest","id":"12801","view":"full"}` |
| What does GetItemInfo return? | `get_record` | `{"type":"lua-function","id":"GetItemInfo","view":"full"}` |
| Which epic plate items require level 78 through 80? | `search` | `{"types":["item"],"filters":{"quality":4,"armorSubclass":4,"minRequiredLevel":78,"maxRequiredLevel":80},"limit":10}` |
| Which quests offer item 35279 as a choice? | `get_relationships` | `{"type":"item","id":"35279","direction":"incoming","relation":"choice-reward"}` |
| Which static symbols mention GetRow? | `search` | `{"types":["offset"],"query":"GetRow","filters":{"subsystem":"client-db"}}` |

Item level measures equipment strength. Required level is the character level needed to use an item. Search supports separate minimum and maximum values for each.

Use `get_coverage` with `{"types":["item","spell"]}` to distinguish missing data from an empty result. Add `includeSources: true` to page through input revisions, checksums, import status and row counts. Use `limit` and `cursor` only with `includeSources: true`. Source pages default to 20 rows.

`get_item_sources` defaults to `method: "loot"`. Choose `vendor`, `craft`, `quest` or `all` for other acquisition questions. Keep estimated seller map coordinates distinct from recorded world coordinates. For items and trainer lessons, `missing-entity` means the requested item or NPC is not in the snapshot. `unknown` means no evidence matched the request. `known` means the catalog returned evidence. A loaded domain does not prove that an empty result is exhaustive in the game.

For a chest, compare its spawn mask with the recorded map difficulty. Cite the returned locator, not the DBC record ID as a row number. Vendor extended costs can include multiple items or points. A price from an item template alone does not establish a token vendor’s total charge.

`get_crafting_materials` plans profession recipes for the finished **item** ID, not the spell ID. Its shopping list counts each base material once across the plan. Inspect the yields and casts before buying. For competing recipes, pass `recipeChoices` keyed by output item ID. Use `buyItemIds` to stop at a chosen intermediate. An incomplete plan does not provide exact totals. For non-profession item conversions, inspect creating spells with `get_item_sources` and check whether using the source item consumes it.

Call `get_relationships` with `view: "summary"` to discover relation names and directions before filtering. Use the default detail view to read evidence and page through links. A link retains its referenced type and ID even when its target record is absent. NPC stock uses outgoing `sells`. Quest givers and recipients use incoming `starts` and `ends`.

In the full record view, inspect `record.gameplay` for calculated reputation, wearable set slots, achievement criteria, spawn positions and spell durations. Compare base boss IDs with difficulty-specific loot owners, and wearable equipment slots with the alternative items for each slot.

## Client input

Supply an English build-12340 client extraction you are authorized to use. Pass its root directory to `--dbc`. The root contains `manifest.json` and `DBFilesClient/` with the original WDBC files. The manifest identifies the build, locale, and SHA-256 digests. Each file is checked against its build-matched schema. See the table inventory for gaps.

A manifest can describe a partial extraction. Each listed DBC must be present and match its digest. Other files in an extraction manifest are ignored. This example shows the manifest shape for one English table:

```json
{
  "format": 1,
  "client": { "build": 12340, "locale": "enGB" },
  "files": [
    {
      "path": "DBFilesClient/Achievement.dbc",
      "sha256": "aaf20be5f21604de7a8b2ad9512b80761e01877e40bab48ec644541a8e860822"
    }
  ]
}
```

For an extraction without a manifest, verify the client version and English locale yourself. Put a text file named `build.info` containing `12340` beside the DBC files, then pass that directory to `--dbc`. The catalog records this build as user-attested. Keep your own source hashes for that input.

The WDBC header contains the record layout and no client build number. A matching column count alone cannot authenticate the client build. Keep the extraction manifest with your files.

## Sources

| Source | Revision | Scope |
| --- | --- | --- |
| [TrinityCore world](https://github.com/TrinityCore/TrinityCore/releases/tag/TDB335.26091) | TDB335.26091 | Stock English server data. The SQL SHA-256 is `1a6cc61f52ae9e5022a8b91758abc23183297ebd0d7ff24f3a30ceb49c72252e`. |
| [WoWDBDefs](https://github.com/wowdev/WoWDBDefs/tree/8308f39154b540e71e7e6e896be1ae28261f4e8c) | `8308f391` | Definitions for decoding original local client tables. Schema metadata from WoWDBDefs contributors is licensed under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). |
| [Milkyway Lua API](https://github.com/suprsokr/milkyway-codex-mcp/tree/7d240972523b4a326409d26b86d30c9bd6cd0a7b/src/data) | `7d240972` | Function signatures, events, widgets, and method inheritance. Empty documentation leaves behavior unknown. |
| [Blizzard UI snapshot](https://github.com/Gethe/wow-ui-source/commit/9640af74c40affd56fd46d6815917f96fc5c9540) | `9640af74` | Build-specific Lua call sites and registrations. These support the particular claims indicated in the record. |
| [Static Markdown catalog](https://github.com/denisdasilvarocha/woltk-data-mcp/blob/main/docs/offsets/windows-x86.md) | Windows x86 build 12340 | Documented symbols and object layout observations for local import. |

The local offset index covers the client database, spell metadata, selected UI methods, and documented object layout observations. Its manifest identifies omitted files and sections. Search for the short symbol name or its qualified identifier. Detail includes original notation, subsystem, platform, value kind, and any qualification attached to the entry.

The repository owner approved the pinned snapshot for repository and npm distribution. The release manifest at `data/manifest.json` records its SHA-256, size, record count, and relationship count. Source revisions and locators are available through `get_coverage` and `get_record`. The build reads only the checked-in archive parts. Custom imports use a separate database. The package is independent of Blizzard Entertainment.
