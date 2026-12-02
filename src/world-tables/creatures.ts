import { entity, linkLoot, links, numeric, stagedRow } from './shared.ts'

import type { RowEvidence, TableDefinition } from './shared.ts'

function writeNpc(evidence: RowEvidence): void {
  const { id, row, link } = evidence
  linkLoot(evidence, 'npc', id, 'loot', 'creature_loot_template', row.lootid)
  linkLoot(
    evidence,
    'npc',
    id,
    'pickpocket-loot',
    'pickpocketing_loot_template',
    row.pickpocketloot
  )
  linkLoot(evidence, 'npc', id, 'skinning-loot', 'skinning_loot_template', row.skinloot)
  for (let difficulty = 1; difficulty <= 3; difficulty += 1) {
    link('npc', id, 'difficulty-variant', 'npc', row[`difficulty_entry_${difficulty}`], {
      difficulty
    })
  }
}

export const creatureTemplate = entity(
  'npc',
  'Creature templates, service flags, families and difficulty variants',
  ['entry'],
  {
    names: ['name'],
    summary(row) {
      return {
        subtitle: row.subname,
        minLevel: row.minlevel,
        maxLevel: row.maxlevel,
        creatureType: row.type,
        rank: row.rank,
        npcFlags: row.npcflag
      }
    },
    refs: [
      ['faction', 'faction-template', 'faction-template'],
      ['family', 'creature-family', 'family'],
      ['VehicleId', 'vehicle', 'vehicle'],
      ['movementId', 'npc-movement-speed', 'movement-speed'],
      ['gossip_menu_id', 'gossip-menu', 'gossip'],
      ['KillCredit1', 'npc', 'kill-credit'],
      ['KillCredit2', 'npc', 'kill-credit']
    ],
    write: writeNpc
  }
)

export const vehicleTables = {
  npc_spellclick_spells: stagedRow(
    'npc-spell-click',
    'Spells cast when interacting with a creature',
    ['npc_entry', 'spell_id'],
    ['npc', 'npc_entry', 'spell-click'],
    [['spell_id', 'spell', 'spell']]
  ),
  vehicle_template: stagedRow(
    'vehicle-template',
    'Server configuration for vehicle NPCs',
    ['creatureId'],
    ['npc', 'creatureId', 'vehicle-settings']
  ),
  vehicle_template_accessory: stagedRow(
    'vehicle-accessory',
    'Creature accessories in vehicle template seat slots',
    ['entry', 'seat_id'],
    ['npc', 'entry', 'vehicle-accessory'],
    [['accessory_entry', 'npc', 'accessory']],
    ['description']
  ),
  vehicle_accessory: stagedRow(
    'vehicle-spawn-accessory',
    'Creature accessories in vehicle spawn seat slots',
    ['guid', 'seat_id'],
    ['npc-spawn', 'guid', 'vehicle-accessory'],
    [['accessory_entry', 'npc', 'accessory']],
    ['description']
  ),
  vehicle_seat_addon: stagedRow(
    'vehicle-seat-settings',
    'Server override of vehicle seat orientation and exit parameters',
    ['SeatEntry'],
    ['vehicle-seat', 'SeatEntry', 'seat-settings']
  )
} satisfies Record<string, TableDefinition>

export const creatureAddonTables = {
  creature_template_spell: links(
    'Spells assigned to creature templates',
    ['CreatureID', 'Index'],
    ({ row, link }) => {
      link('npc', row.CreatureID, 'spell', 'spell', row.Spell, { index: row.Index })
    }
  ),
  creature_equip_template: stagedRow(
    'npc-equipment',
    'Equipment variant slots for creature templates',
    ['CreatureID', 'ID'],
    ['npc', 'CreatureID', 'equipment'],
    [
      ['ItemID1', 'item', 'main-hand'],
      ['ItemID2', 'item', 'off-hand'],
      ['ItemID3', 'item', 'ranged']
    ]
  ),
  creature_template_addon: stagedRow(
    'npc-template-settings',
    'Creature template mounts, emotes and appearance settings',
    ['entry'],
    ['npc', 'entry', 'appearance'],
    [
      ['MountCreatureID', 'npc', 'mount-creature'],
      ['path_id', 'waypoint-path', 'waypoint-path']
    ]
  ),
  creature_addon: stagedRow(
    'npc-spawn-settings',
    'Creature placement mounts, emotes and appearance settings',
    ['guid'],
    ['npc-spawn', 'guid', 'appearance'],
    [
      ['MountCreatureID', 'npc', 'mount-creature'],
      ['path_id', 'waypoint-path', 'waypoint-path']
    ]
  )
} satisfies Record<string, TableDefinition>

export const creatureBehaviorTables = {
  creature_template_resistance: stagedRow(
    'npc-resistance',
    'Creature template resistance values by spell school',
    ['CreatureID', 'School'],
    ['npc', 'CreatureID', 'resistance']
  ),
  creature_template_movement: stagedRow(
    'npc-movement',
    'Movement and interaction rules for a creature template',
    ['CreatureId'],
    ['npc', 'CreatureId', 'movement']
  ),
  creature_movement_override: stagedRow(
    'npc-spawn-movement',
    'Per-placement override of NPC movement and interaction rules',
    ['SpawnId'],
    ['npc-spawn', 'SpawnId', 'movement']
  ),
  creature_movement_info: entity('npc-movement-speed', 'Creature walk and run speed overrides', [
    'MovementID'
  ]),
  creature_model_info: entity(
    'npc-model-settings',
    'Creature model bounding radius, combat reach and gender variant',
    ['DisplayID'],
    {
      refs: [
        ['DisplayID', 'creature-display-info', 'display'],
        ['DisplayID_Other_Gender', 'creature-display-info', 'other-gender-display']
      ]
    }
  ),
  creature_classlevelstats: entity(
    'npc-level-stats',
    'Base creature stats by creature class, level and expansion',
    ['level', 'class']
  ),
  creature_formations: links(
    'Leader and member placement GUIDs and movement rules for NPC formations',
    ['memberGUID'],
    ({ row, link }) => {
      link('npc-spawn', row.leaderGUID, 'formation-member', 'npc-spawn', row.memberGUID, row)
    }
  ),
  linked_respawn: links(
    'Instance respawn dependencies among creature and game object placements',
    ['guid', 'linkType'],
    ({ row, link }) => {
      const types = [
        ['npc-spawn', 'npc-spawn'],
        ['npc-spawn', 'game-object-spawn'],
        ['game-object-spawn', 'game-object-spawn'],
        ['game-object-spawn', 'npc-spawn']
      ][numeric(row.linkType)]
      if (types) {
        const [dependent, master] = types
        link(dependent, row.guid, 'respawn-depends-on', master, row.linkedGuid, row)
      }
    }
  ),
  creature_summon_groups: {
    ...links(
      'Creature, game object and map summon groups with creature placements',
      ['summonerType', 'summonerId', 'groupId', 'entry', 'position_x', 'position_y', 'position_z'],
      ({ row, group, link }) => {
        const type = ['npc', 'game-object', 'map'][numeric(row.summonerType)]
        if (type) {
          const id = `${type}:${row.summonerId}:${row.groupId}`
          if (
            group(
              'summon-group',
              id,
              `Summon group ${id}`,
              `creature_summon_groups[summonerType=${row.summonerType},summonerId=${row.summonerId},groupId=${row.groupId}]`
            )
          ) {
            link(type, String(row.summonerId), 'summon-group', 'summon-group', id)
          }
          link('summon-group', id, 'summons', 'npc', row.entry, row)
        }
      }
    ),
    types: ['summon-group']
  }
} satisfies Record<string, TableDefinition>
