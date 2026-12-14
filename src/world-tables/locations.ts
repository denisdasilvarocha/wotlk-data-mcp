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
      link(type, id, 'map', 'map', row.map?.toString())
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
