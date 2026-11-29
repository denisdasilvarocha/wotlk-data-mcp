# Query the build 12340 catalog

Use `get_record` when you know the type and ID. Use `get_coverage` to discover record types or check a missing input. Add `includeSources: true` for input revisions, checksums, build, import status and row counts.

## Search

For a known English name, pass `types` and `match: "exact"` to `search`. Omit `match` for a partial name. An exact match can still return several ranks, difficulties or faction variants. Inspect their IDs. Pass `nextCursor` back as `cursor` with the same filters to read another page.

| Question | Tool | Arguments |
| --- | --- | --- |
| Which build is installed? | `get_record` | `{"type":"build","id":"12340"}` |
| Which items are named Warglaive of Azzinoth? | `search` | `{"types":["item"],"query":"Warglaive of Azzinoth","match":"exact"}` |
| Which boss drops Last Laugh, and which difficulty owns the loot? | `get_item_sources` | `{"id":"40402"}` |
| Does Gelman Stonehand teach Smelt Silver? | `get_trainer_spells` | `{"id":"5513","query":"Smelt Silver"}` |
| How much reputation does The Light of Dawn award? | `get_record` | `{"type":"quest","id":"12801"}` |
| What does GetItemInfo return? | `get_record` | `{"type":"lua-function","id":"GetItemInfo"}` |
| Which epic plate items require level 78 through 80? | `search` | `{"types":["item"],"filters":{"quality":4,"armorSubclass":4,"minRequiredLevel":78,"maxRequiredLevel":80},"limit":10}` |
| Which quests offer item 35279 as a choice? | `get_relationships` | `{"type":"item","id":"35279","direction":"incoming","relation":"choice-reward"}` |
| Which static symbols mention GetRow? | `search` | `{"types":["offset"],"query":"GetRow","filters":{"subsystem":"client-db"}}` |

Item level measures equipment strength. Required level is the character level needed to use an item. Search supports separate minimum and maximum values for each.

Use `get_coverage` with `{"types":["item","spell"]}` to distinguish missing data from a search with zero matches. Use `includeSources` for each table’s status and checksum. A full source inventory can be large. Select types to narrow it.

A relationship keeps the referenced type and ID even when its target is absent. A title can have no known awarding achievement. Missing acquisition links leave the source unknown.

Use `npc` or its alias `creature` for a creature ID. For direct vendor stock, follow outgoing `sells` links. Quest givers and recipients link to the quest through incoming `starts` and `ends` links. Follow all pages before drawing conclusions about inventory or lessons.

In `get_record`, inspect `record.gameplay` for calculated reputation, wearable set slots, achievement criteria, spawn positions and spell durations. Raw fields and source locators remain available. Compare base boss IDs with difficulty-specific loot owners, and wearable equipment slots with the alternative items for each slot.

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
