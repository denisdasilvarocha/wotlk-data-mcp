import { stagedRow } from './shared.ts'

import type { TableDefinition } from './shared.ts'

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
