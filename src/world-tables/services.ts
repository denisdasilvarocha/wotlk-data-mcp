import { entity, links, numeric, stagedRow } from './shared.ts'

import type { TableDefinition } from './shared.ts'

export const npcServiceTables = {
  npc_vendor: {
    ...entity(
      'vendor-stock',
      'NPC vendor stock, counts, restocking and extended costs',
      ['entry', 'item', 'ExtendedCost'],
      { refs: [['ExtendedCost', 'item-extended-cost', 'extended-cost']] }
    ),
    write({ id, row, link }): void {
      link('npc', row.entry, 'stock', 'vendor-stock', id)
      const item = numeric(row.item)
      if (item < 0) {
        link('npc', row.entry, 'shares-stock-with', 'npc', -item, { stockId: id })
      } else {
        link('npc', row.entry, 'sells', 'item', item, {
          stockId: id,
          slot: row.slot,
          maxCount: row.maxcount,
          restockSeconds: row.incrtime,
          extendedCostId: row.ExtendedCost
        })
      }
    }
  },
  trainer: entity('trainer', 'NPC trainer services, type and greeting', ['Id'], {
    names: ['Greeting'],
    write({ id, row, link }) {
      const type =
        typeof row.Type === 'number' ? ['class', 'race', 'spell', 'class'][row.Type] : undefined
      if (type) {
        link('trainer', id, `requires-${type}`, type, row.Requirement)
      }
    }
  }),
  creature_default_trainer: links(
    'Assignments of trainers to NPC templates',
    ['CreatureId'],
    ({ row, link }) => {
      link('npc', row.CreatureId, 'trainer', 'trainer', row.TrainerId)
    }
  ),
  trainer_spell: stagedRow(
    'trainer-spell',
    'Trainer lessons, cost and spell or skill requirements',
    ['TrainerId', 'SpellId'],
    ['trainer', 'TrainerId', 'teaches'],
    [
      ['SpellId', 'spell', 'spell'],
      ['ReqSkillLine', 'skill-line', 'requires-skill'],
      ['ReqAbility1', 'spell', 'prerequisite'],
      ['ReqAbility2', 'spell', 'prerequisite'],
      ['ReqAbility3', 'spell', 'prerequisite']
    ]
  ),
  npc_text: entity('gossip-text', 'NPC gossip text variants and probability weights', ['ID'], {
    names: ['text0_0', 'text0_1'],
    write({ id, row, link }) {
      for (let i = 0; i <= 7; i += 1) {
        link('gossip-text', id, 'broadcast-text', 'broadcast-text', row[`BroadcastTextID${i}`], {
          slot: i
        })
      }
    }
  }),
  gossip_menu: {
    ...links(
      'Gossip menu entries and their greeting text',
      ['MenuID', 'TextID'],
      ({ table, row, group, link }) => {
        const menu = String(row.MenuID)
        group('gossip-menu', menu, `Gossip menu ${menu}`, `${table}.MenuID=${menu}`)
        link('gossip-menu', menu, 'text', 'gossip-text', row.TextID)
      }
    ),
    types: ['gossip-menu']
  },
  gossip_menu_option: entity(
    'gossip-option',
    'Gossip options, text, action menus and map markers',
    ['MenuID', 'OptionID'],
    {
      names: ['OptionText'],
      refs: [
        ['OptionBroadcastTextID', 'broadcast-text', 'broadcast-text'],
        ['BoxBroadcastTextID', 'broadcast-text', 'confirmation-text'],
        ['ActionMenuID', 'gossip-menu', 'opens-menu'],
        ['ActionPoiID', 'point-of-interest', 'map-marker']
      ],
      write({ id, row, link }) {
        link('gossip-menu', row.MenuID === 0 ? '0' : row.MenuID, 'option', 'gossip-option', id)
      }
    }
  ),
  creature_text: stagedRow(
    'npc-dialogue',
    'Creature dialogue or emotes with probability and broadcast text',
    ['CreatureID', 'GroupID', 'ID'],
    ['npc', 'CreatureID', 'dialogue'],
    [['BroadcastTextId', 'broadcast-text', 'broadcast-text']],
    ['Text', 'comment']
  ),
  broadcast_text: entity('broadcast-text', 'English broadcast dialogue and emotes', ['ID'], {
    names: ['Text', 'Text1']
  }),
  page_text: entity('page-text', 'English readable pages and next-page references', ['ID'], {
    names: ['Text'],
    refs: [['NextPageID', 'page-text', 'next-page']]
  }),
  points_of_interest: entity(
    'point-of-interest',
    'Named gossip map markers and coordinates',
    ['ID'],
    { names: ['Name'] }
  )
} satisfies Record<string, TableDefinition>
