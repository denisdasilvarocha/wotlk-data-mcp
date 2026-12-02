import { entity, links, numeric, stagedRow } from './shared.ts'

import type { TableDefinition } from './shared.ts'

function eventSpawn(type: string): TableDefinition {
  return links(`Event-controlled ${type} placements`, ['guid', 'eventEntry'], ({ row, link }) => {
    const event = numeric(row.eventEntry)
    link('world-event', Math.abs(event), 'spawn', type, row.guid, { activeDuringEvent: event > 0 })
  })
}

function eventQuest(type: string): TableDefinition {
  return links(`Event-only ${type} quests`, ['id', 'quest', 'eventEntry'], ({ row, link }) => {
    link('world-event', row.eventEntry, 'quest', 'quest', row.quest, {
      giverType: type,
      giverId: row.id
    })
    link(type, row.id, 'starts', 'quest', row.quest, { eventId: row.eventEntry })
  })
}

export const worldEventTables = {
  game_event: entity(
    'world-event',
    'Stock world events, event times and linked holidays',
    ['eventEntry'],
    {
      names: ['description'],
      summary(row) {
        return { holiday: row.holiday, startTime: row.start_time, endTime: row.end_time }
      },
      refs: [['holiday', 'holiday', 'holiday']]
    }
  ),
  game_event_creature: eventSpawn('npc-spawn'),
  game_event_gameobject: eventSpawn('game-object-spawn'),
  game_event_creature_quest: eventQuest('npc'),
  game_event_gameobject_quest: eventQuest('game-object'),
  game_event_seasonal_questrelation: links(
    'Seasonal event quests',
    ['questId', 'eventEntry'],
    ({ row, link }) => {
      link('world-event', row.eventEntry, 'seasonal-quest', 'quest', row.questId)
    }
  ),
  game_event_npc_vendor: stagedRow(
    'event-vendor-stock',
    'Event-specific vendor stock and extended costs',
    ['guid', 'item'],
    ['world-event', 'eventEntry', 'vendor-stock'],
    [
      ['guid', 'npc-spawn', 'sold-at'],
      ['item', 'item', 'item'],
      ['ExtendedCost', 'item-extended-cost', 'extended-cost']
    ]
  ),
  game_event_battleground_holiday: links(
    'Event-specific battleground weekends',
    ['EventEntry'],
    ({ row, link }) => {
      link('world-event', row.EventEntry, 'battleground', 'battleground', row.BattlegroundID)
    }
  ),
  game_event_arena_seasons: stagedRow(
    'arena-season',
    'Arena season event definitions',
    ['season', 'eventEntry'],
    ['world-event', 'eventEntry', 'arena-season']
  ),
  game_event_condition: stagedRow(
    'event-condition',
    'World event progress conditions',
    ['eventEntry', 'condition_id'],
    ['world-event', 'eventEntry', 'condition'],
    [],
    ['description']
  ),
  game_event_prerequisite: links(
    'World event dependencies',
    ['eventEntry', 'prerequisite_event'],
    ({ row, link }) => {
      link('world-event', row.eventEntry, 'prerequisite', 'world-event', row.prerequisite_event)
    }
  ),
  game_event_npcflag: stagedRow(
    'event-npc-flags',
    'Event-specific NPC service flags',
    ['guid', 'eventEntry'],
    ['world-event', 'eventEntry', 'npc-flags'],
    [['guid', 'npc-spawn', 'spawn']]
  ),
  game_event_model_equip: stagedRow(
    'event-npc-appearance',
    'Event-specific NPC models and equipment overrides',
    ['guid'],
    ['world-event', 'eventEntry', 'npc-appearance'],
    [['guid', 'npc-spawn', 'spawn']]
  ),
  game_event_pool: links(
    'Spawn pools enabled for a world event',
    ['pool_entry'],
    ({ row, link }) => {
      link('world-event', row.eventEntry, 'spawn-pool', 'spawn-pool', row.pool_entry)
    }
  ),
  game_event_quest_condition: stagedRow(
    'event-quest-condition',
    'Quest progress applied to world event conditions',
    ['quest'],
    ['world-event', 'eventEntry', 'quest-condition'],
    [['quest', 'quest', 'quest']]
  ),
  holiday_dates: stagedRow(
    'holiday-date',
    'Stock override of client holiday dates',
    ['id', 'date_id'],
    ['holiday', 'id', 'date']
  )
} satisfies Record<string, TableDefinition>
