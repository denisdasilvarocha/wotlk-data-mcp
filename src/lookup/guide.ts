export const instructions = `World of Warcraft: Wrath of the Lich King 3.3.5a (build 12340) reference catalog: TrinityCore world database, client DBC tables, Lua API and client offsets.
Use the lookup tool for any 3.3.5a fact (items, spells, talents, NPCs, quests, loot, vendors, trainers, crafting, achievements, maps, factions, Lua API, memory offsets) instead of answering from memory or the web: later patches changed most numbers and IDs.
Workflow: search by name to get a type + id, then record, links, sources, materials or lessons on that id. Batch independent steps in one call.
Answers: cite source and locator. status "unknown" means no evidence, not absence. Check spell rank, faction and instance difficulty, because one name often maps to many ids.`

export const description = `Read the WotLK 3.3.5a catalog. Send 1-20 requests; they run in order and results return in the same order. Every request needs op.
Ops:
- search: find records by name. Pass types (e.g. item, spell, npc, quest, game-object, achievement, area, map, faction, talent, lua-function, lua-event, lua-widget, lua-method, offset) and match "exact" when you know the name; without types, dialogue and text records crowd results. query "" with filters lists records.
- record: one record by type + id. view facts adds gameplay detail (spell effects, durations), full the raw row.
- links: relationships of type + id. Start with view "summary" to see relation groups and counts, then filter by relation and direction. Common outgoing: npc sells/starts/ends/loot/trainer/spawn, item spell/disenchants-into, quest requires-item. Item incoming reagent = recipes that use it.
- sources: how to get an item (id = item entry): loot, vendor, craft, quest. method "overview" gives one example per method.
- materials: crafting tree for an item id, quantity, view "shopping" for a flat list of base materials.
- lessons: spells a trainer NPC teaches (id = npc entry), optional query to filter.
- coverage: loaded record types and sources.
Which NPC teaches spell X: links spell id incoming relation spell → trainer-spell id, links that incoming relation teaches → trainer id, links that incoming relation trainer → npc.
Views default to brief. compact returns column tables for long lists, detail adds evidence. Pages hold 10 (limit up to 100); pass nextCursor back as cursor.`
