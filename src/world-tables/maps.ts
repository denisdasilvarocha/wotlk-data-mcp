import { entity, links, stagedRow } from './shared.ts'

import type { TableDefinition } from './shared.ts'

export const mapTables = {
  transports: entity('transport', 'Named ship and zeppelin transport placements', ['guid'], {
    names: ['name'],
    refs: [['entry', 'game-object', 'template']]
  }),
  areatrigger_teleport: entity(
    'area-teleport',
    'Area trigger teleports with target coordinates',
    ['ID'],
    {
      names: ['Name'],
      refs: [['ID', 'area-trigger', 'trigger']],
      write({ id, row, link }) {
        link('area-teleport', id, 'destination-map', 'map', row.target_map?.toString())
      }
    }
  ),
  areatrigger_involvedrelation: links(
    'Quest objectives completed by reaching an area trigger',
    ['id'],
    ({ row, link }) => {
      link('quest', row.quest, 'destination-trigger', 'area-trigger', row.id)
    }
  ),
  areatrigger_tavern: entity('tavern', 'Area triggers for taverns and rest areas', ['id'], {
    names: ['name'],
    refs: [['id', 'area-trigger', 'trigger']]
  }),
  graveyard_zone: stagedRow(
    'graveyard-zone',
    'Faction restrictions and zone associations for graveyards',
    ['ID', 'GhostZone'],
    ['area', 'GhostZone', 'graveyard'],
    [['ID', 'world-safe-location', 'location']],
    ['Comment']
  ),
  instance_template: entity('instance', 'Instance map, parent map and mount rules', ['map'], {
    refs: [['parent', 'map', 'parent-map']],
    write({ id, link }) {
      link('instance', id, 'map', 'map', id)
    }
  }),
  instance_encounters: entity(
    'instance-encounter',
    'Instance encounter credit for a creature kill or spell cast',
    ['entry'],
    {
      names: ['comment'],
      refs: [
        ['entry', 'dungeon-encounter', 'encounter'],
        ['lastEncounterDungeon', 'lfg-dungeon', 'completes-dungeon']
      ],
      write({ id, row, link }) {
        if (row.creditType === 0 || row.creditType === 1) {
          link(
            'instance-encounter',
            id,
            'credit',
            row.creditType === 0 ? 'npc' : 'spell',
            row.creditEntry
          )
        }
      }
    }
  ),
  instance_spawn_groups: stagedRow(
    'instance-spawn-group',
    'Instance boss states controlling spawn groups',
    ['instanceMapId', 'bossStateId', 'spawnGroupId', 'bossStates'],
    ['instance', 'instanceMapId', 'spawn-group-rule'],
    [['spawnGroupId', 'spawn-group', 'spawn-group']]
  ),
  access_requirement: entity(
    'instance-access',
    'Level, gear, quest and achievement gates by map difficulty',
    ['mapId', 'difficulty'],
    {
      names: ['comment'],
      refs: [
        ['item', 'item', 'required-item'],
        ['item2', 'item', 'alternate-required-item'],
        ['quest_done_A', 'quest', 'alliance-quest'],
        ['quest_done_H', 'quest', 'horde-quest'],
        ['completed_achievement', 'achievement', 'required-achievement']
      ],
      write({ id, row, link }) {
        link('map', row.mapId?.toString(), 'access', 'instance-access', id)
      }
    }
  ),
  battleground_template: entity(
    'battleground-rules',
    'Battleground rules, minimum levels and team starting locations',
    ['ID'],
    {
      names: ['Comment'],
      refs: [
        ['ID', 'battleground', 'battleground'],
        ['AllianceStartLoc', 'world-safe-location', 'alliance-start'],
        ['HordeStartLoc', 'world-safe-location', 'horde-start']
      ]
    }
  ),
  battlemaster_entry: links(
    'Battleground queues provided by battlemasters',
    ['entry'],
    ({ row, link }) => {
      link('npc', row.entry, 'battleground-queue', 'battleground', row.bg_template)
    }
  ),
  lfg_dungeon_template: entity(
    'lfg-dungeon-entrance',
    'Named dungeon finder teleport destinations',
    ['dungeonId'],
    {
      names: ['name'],
      refs: [['dungeonId', 'lfg-dungeon', 'dungeon']]
    }
  ),
  lfg_dungeon_rewards: stagedRow(
    'lfg-dungeon-reward',
    'Dungeon finder quest rewards by player level',
    ['dungeonId', 'maxLevel'],
    ['lfg-dungeon', 'dungeonId', 'reward'],
    [
      ['firstQuestId', 'quest', 'first-completion-reward'],
      ['otherQuestId', 'quest', 'repeat-completion-reward']
    ]
  )
} satisfies Record<string, TableDefinition>
