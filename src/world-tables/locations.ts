import { entity, links, numeric, stagedRow } from './shared.ts'

import type { TableDefinition } from './shared.ts'

function spawn(type: string, ownerType: string): TableDefinition {
  return entity(type, `Stock ${ownerType} placements`, ['guid'], {
    summary(row) {
      return {
        entry: row.id,
        map: row.map,
        x: row.position_x,
        y: row.position_y,
        z: row.position_z,
        orientation: row.orientation,
        spawnMask: row.spawnMask,
        phaseMask: row.phaseMask
      }
    },
    write({ id, row, link }) {
      link(ownerType, row.id, 'spawn', type, id)
      if (row.map !== undefined && row.map !== null) {
        link(type, id, 'map', 'map', String(row.map))
      }
      link(type, id, 'zone', 'area', row.zoneId)
      link(type, id, 'area', 'area', row.areaId)
    }
  })
}

export const placementTables = {
  creature: spawn('npc-spawn', 'npc'),
  gameobject: spawn('game-object-spawn', 'game-object')
} satisfies Record<string, TableDefinition>

export const spawnPoolTables = {
  pool_template: entity('spawn-pool', 'Spawn pool limits and descriptions', ['entry'], {
    names: ['description']
  }),
  pool_members: links(
    'Individual spawn choices and weights in spawn pools',
    ['type', 'spawnId'],
    ({ row, link }) => {
      const type = ['npc-spawn', 'game-object-spawn', 'spawn-pool'][numeric(row.type)]
      if (type) {
        link('spawn-pool', row.poolSpawnId, 'member', type, row.spawnId, {
          chance: row.chance,
          description: row.description
        })
      }
    }
  ),
  spawn_group_template: entity('spawn-group', 'Spawn groups and group rules', ['groupId'], {
    names: ['groupName']
  }),
  spawn_group: links(
    'Membership of a creature or game object placement in a spawn group',
    ['groupId', 'spawnType', 'spawnId'],
    ({ row, link }) => {
      const type = ['npc-spawn', 'game-object-spawn'][numeric(row.spawnType)]
      if (type) {
        link('spawn-group', String(row.groupId), 'spawn', type, row.spawnId)
      }
    }
  )
} satisfies Record<string, TableDefinition>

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
        if (row.target_map !== undefined && row.target_map !== null) {
          link('area-teleport', id, 'destination-map', 'map', String(row.target_map))
        }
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
        if (row.mapId !== undefined && row.mapId !== null) {
          link('map', String(row.mapId), 'access', 'instance-access', id)
        }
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

export const waypointData: TableDefinition = {
  ...entity('waypoint', 'NPC path coordinates, movement type and delay', ['id', 'point'], {
    summary(row) {
      return {
        point: row.point,
        x: row.position_x,
        y: row.position_y,
        z: row.position_z,
        orientation: row.orientation,
        delayMs: row.delay,
        moveType: row.move_type
      }
    }
  }),
  types: ['waypoint', 'waypoint-path'],
  write({ id, row, group, link }) {
    const path = String(row.id)
    group('waypoint-path', path, `Waypoint path ${path}`, `waypoint_data[id=${path}]`)
    link('waypoint-path', path, 'waypoint', 'waypoint', id)
  }
}

export const gameWeather = stagedRow(
  'zone-weather',
  'Seasonal rain, snow and storm probabilities by zone',
  ['zone'],
  ['area', 'zone', 'weather']
)
