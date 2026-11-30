import type { CatalogWriter } from './catalog-types.ts'

export type WorldRow = Record<string, string | number | null>

interface RowEvidence {
  table: string
  row: WorldRow
  id: string
  link(
    this: void,
    fromType: string,
    fromId: string | number | null | undefined,
    relation: string,
    toType: string,
    toId: string | number | null | undefined,
    fields?: Record<string, unknown>
  ): void
  group(this: void, type: string, id: string, name: string, locator: string): boolean
}

type Reference = [column: string, type: string, relation: string]

interface TableDefinition {
  purpose: string
  types: string[]
  key: string[]
  entity?: string
  names?: string[]
  summary?: (row: WorldRow) => Record<string, unknown>
  refs?: Reference[]
  write?: (evidence: RowEvidence) => void
}

const objectTypes = [
  'door',
  'button',
  'questgiver',
  'chest',
  'binder',
  'generic',
  'trap',
  'chair',
  'spell-focus',
  'text',
  'goober',
  'transport',
  'area-damage',
  'camera',
  'map-object',
  'moving-transport',
  'duel-flag',
  'fishing-node',
  'ritual',
  'mailbox',
  'unused-20',
  'guard-post',
  'spellcaster',
  'meeting-stone',
  'flag-stand',
  'fishing-hole',
  'flag-drop',
  'mini-game',
  'unused-28',
  'capture-point',
  'aura-generator',
  'dungeon-difficulty',
  'barber-chair',
  'destructible-building',
  'guild-bank',
  'trapdoor'
]

const lootTables = [
  'creature_loot_template',
  'disenchant_loot_template',
  'fishing_loot_template',
  'gameobject_loot_template',
  'item_loot_template',
  'mail_loot_template',
  'milling_loot_template',
  'pickpocketing_loot_template',
  'prospecting_loot_template',
  'reference_loot_template',
  'skinning_loot_template',
  'spell_loot_template'
]

const playableRaces = [1, 2, 3, 4, 5, 6, 7, 8, 10, 11]
const playableClasses = [1, 2, 3, 4, 5, 6, 7, 8, 9, 11]

function numeric(value: WorldRow[string] | undefined): number {
  return typeof value === 'number' ? value : 0
}

function present(value: WorldRow[string] | undefined): value is string | number {
  return typeof value === 'number' ? value > 0 : typeof value === 'string' && value.length > 0
}

function nameFrom(row: WorldRow, names: string[]): string | undefined {
  for (const column of names) {
    const value = row[column]
    if (typeof value === 'string' && value.trim()) {
      return value.trim().slice(0, 240)
    }
  }
  return undefined
}

function keyFrom(row: WorldRow, table: string, key: string[]): string {
  return key
    .map((column) => {
      const value = row[column]
      if (value === undefined || value === null) {
        throw new Error(`World table ${table} has no value in key column ${column}`)
      }
      return value
    })
    .join(':')
}

function entity(
  type: string,
  purpose: string,
  key: string[],
  fields: Omit<TableDefinition, 'purpose' | 'types' | 'key' | 'entity'> = {}
): TableDefinition {
  return { purpose, types: [type], entity: type, key, ...fields }
}

function links(
  purpose: string,
  key: string[],
  write: (evidence: RowEvidence) => void
): TableDefinition {
  return { purpose, types: [], key, write }
}

function stagedRow(
  type: string,
  purpose: string,
  key: string[],
  owner: [string, string, string],
  refs: Reference[] = [],
  names: string[] = []
): TableDefinition {
  const [ownerType, column, relation] = owner
  return entity(type, purpose, key, {
    names,
    refs,
    write({ id, row, link }) {
      link(ownerType, row[column], relation, type, id)
    }
  })
}

function questGiver(type: string, relation: string): TableDefinition {
  return links(`Quest ${relation} for ${type} templates`, ['id', 'quest'], ({ row, link }) => {
    link(type, row.id, relation, 'quest', row.quest)
  })
}

function factionChange(type: string): TableDefinition {
  return links(
    `Alliance and Horde ${type} equivalents for faction changes`,
    ['alliance_id', 'horde_id'],
    ({ row, link }) => {
      link(type, row.alliance_id, 'faction-equivalent', type, row.horde_id, {
        alliance: row.alliance_id,
        horde: row.horde_id,
        allianceSourceRace: row.race_A,
        hordeSourceRace: row.race_H,
        allianceComment: row.commentA,
        hordeComment: row.commentH
      })
    }
  )
}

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

function lootId(table: string, entry: string | number): string {
  return `${table}:${entry}`
}

function linkLoot(
  evidence: RowEvidence,
  fromType: string,
  fromId: string | number,
  relation: string,
  table: string,
  entry: WorldRow[string] | undefined
): void {
  if (present(entry)) {
    evidence.link(fromType, fromId, relation, 'loot-table', lootId(table, entry))
  }
}

function writeItem(evidence: RowEvidence): void {
  const { id, row, link } = evidence
  for (let slot = 1; slot <= 5; slot += 1) {
    link('item', id, 'spell', 'spell', row[`spellid_${slot}`], {
      slot,
      trigger: row[`spelltrigger_${slot}`],
      charges: row[`spellcharges_${slot}`]
    })
  }
  linkLoot(evidence, 'item', id, 'disenchants-into', 'disenchant_loot_template', row.DisenchantID)
}

function writeQuest({ id, row, link }: RowEvidence): void {
  for (let slot = 1; slot <= 6; slot += 1) {
    link('quest', id, 'choice-reward', 'item', row[`RewardChoiceItemID${slot}`], {
      slot,
      quantity: row[`RewardChoiceItemQuantity${slot}`]
    })
    link('quest', id, 'requires-item', 'item', row[`RequiredItemId${slot}`], {
      slot,
      quantity: row[`RequiredItemCount${slot}`]
    })
  }
  for (let slot = 1; slot <= 4; slot += 1) {
    link('quest', id, 'guaranteed-reward', 'item', row[`RewardItem${slot}`], {
      slot,
      quantity: row[`RewardAmount${slot}`]
    })
    link('quest', id, 'objective-drop', 'item', row[`ItemDrop${slot}`], {
      slot,
      quantity: row[`ItemDropQuantity${slot}`]
    })
    const target = numeric(row[`RequiredNpcOrGo${slot}`])
    link('quest', id, 'objective', target < 0 ? 'game-object' : 'npc', Math.abs(target), {
      slot,
      quantity: row[`RequiredNpcOrGoCount${slot}`],
      text: row[`ObjectiveText${slot}`]
    })
  }
  for (let slot = 1; slot <= 5; slot += 1) {
    link('quest', id, 'reputation-reward', 'faction', row[`RewardFactionID${slot}`], {
      slot,
      valueId: row[`RewardFactionValue${slot}`],
      override: row[`RewardFactionOverride${slot}`]
    })
  }
}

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

function writeGameObject(evidence: RowEvidence): void {
  const { id, row, link } = evidence
  const type = numeric(row.type)
  if (type === 3 || type === 25) {
    linkLoot(evidence, 'game-object', id, 'loot', 'gameobject_loot_template', row.Data1)
    link('game-object', id, 'lock', 'lock', type === 3 ? row.Data0 : row.Data4)
  }
  if (type === 0 || type === 1) {
    link('game-object', id, 'lock', 'lock', row.Data1)
  }
  if (
    type === 2 ||
    type === 6 ||
    type === 10 ||
    type === 12 ||
    type === 13 ||
    type === 24 ||
    type === 26
  ) {
    link('game-object', id, 'lock', 'lock', row.Data0)
  }
  if (type === 2) {
    link('game-object', id, 'gossip', 'gossip-menu', row.Data3)
  }
  if (type === 9) {
    link('game-object', id, 'page-text', 'page-text', row.Data0)
  }
  if (type === 10) {
    link('game-object', id, 'gossip', 'gossip-menu', row.Data19)
    link('game-object', id, 'spell', 'spell', row.Data10)
    link('game-object', id, 'quest', 'quest', row.Data1)
  }
  if (type === 15) {
    link('game-object', id, 'path', 'taxi-path', row.Data0)
  }
  if (type === 22) {
    link('game-object', id, 'spell', 'spell', row.Data0)
  }
}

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

function lootTable(table: string): TableDefinition {
  return {
    ...entity(
      'loot-entry',
      `Loot entries and group rules for ${table.replace('_loot_template', '').replaceAll('_', ' ')}`,
      ['Entry', 'Item'],
      {
        summary(row) {
          return {
            item: present(row.Reference) ? undefined : row.Item,
            reference: present(row.Reference) ? row.Reference : undefined,
            chance: row.Chance,
            questRequired: row.QuestRequired,
            lootMode: row.LootMode,
            groupId: row.GroupId,
            minCount: row.MinCount,
            maxCount: row.MaxCount
          }
        }
      }
    ),
    types: ['loot-entry', 'loot-table'],
    write(evidence) {
      const { id, row, link, group } = evidence
      const entry = String(row.Entry)
      const loot = lootId(table, entry)
      const first = group('loot-table', loot, `${table} ${entry}`, `Entry=${entry}`)
      link('loot-table', loot, 'loot-entry', 'loot-entry', id)
      if (present(row.Reference)) {
        linkLoot(
          evidence,
          'loot-entry',
          id,
          'references-loot',
          'reference_loot_template',
          row.Reference
        )
      } else {
        link('loot-entry', id, 'loot-item', 'item', row.Item)
      }
      if (!first) {
        return
      }
      if (table === 'fishing_loot_template') {
        link('area', entry, 'fishing-loot', 'loot-table', loot)
      }
      if (table === 'prospecting_loot_template' || table === 'milling_loot_template') {
        link(
          'item',
          entry,
          table.startsWith('milling') ? 'milling-loot' : 'prospecting-loot',
          'loot-table',
          loot
        )
      }
      if (table === 'mail_loot_template') {
        link('mail-template', entry, 'loot', 'loot-table', loot)
      }
      if (table === 'item_loot_template') {
        link('item', entry, 'loot', 'loot-table', loot)
      }
      if (table === 'spell_loot_template') {
        link('spell', entry, 'loot', 'loot-table', loot)
      }
    }
  }
}

function writeCondition({ id, row, link, group }: RowEvidence): void {
  const sourceType = numeric(row.SourceTypeOrReferenceId)
  const sourceGroup = String(row.SourceGroup)
  const sourceEntry = String(row.SourceEntry)
  const sourceTable = lootTables[sourceType - 1]
  if (sourceTable) {
    link(
      'loot-entry',
      `${lootId(sourceTable, sourceGroup)}:${sourceEntry}`,
      'condition',
      'condition',
      id
    )
  }
  if (sourceType === 14) {
    link('gossip-menu', sourceGroup, 'text-condition', 'condition', id, { textId: row.SourceEntry })
  }
  if (sourceType === 15) {
    link('gossip-option', `${sourceGroup}:${sourceEntry}`, 'condition', 'condition', id)
  }
  if (sourceType === 16) {
    link('npc', row.SourceEntry, 'vehicle-condition', 'condition', id)
  }
  if (sourceType === 17) {
    link('spell', row.SourceEntry, 'condition', 'condition', id)
  }
  if (sourceType === 18) {
    link('npc-spell-click', `${sourceGroup}:${sourceEntry}`, 'condition', 'condition', id)
  }
  if (sourceType === 19) {
    link('quest', row.SourceEntry, 'condition', 'condition', id)
  }
  if (sourceType === 21) {
    link('npc', row.SourceGroup, 'vehicle-spell-condition', 'condition', id, {
      spellId: row.SourceEntry
    })
  }
  if (sourceType === 23) {
    link('npc', sourceGroup, 'vendor-condition', 'condition', id, { itemId: row.SourceEntry })
  }
  if (sourceType === 30) {
    link('area-trigger', row.SourceEntry, 'condition', 'condition', id)
  }
  if (sourceType < 0) {
    const reference = String(-sourceType)
    group(
      'condition-group',
      reference,
      `Condition group ${reference}`,
      `SourceTypeOrReferenceId=${sourceType}`
    )
    link('condition-group', reference, 'condition', 'condition', id)
  }
  const reference = numeric(row.ConditionTypeOrReference)
  if (reference < 0) {
    link('condition', id, 'references-condition-group', 'condition-group', -reference)
  }
}

function classRaceLinks({ id, row, link }: RowEvidence, type: string): void {
  link(type, id, 'race', 'race', row.race)
  link(type, id, 'class', 'class', row.class)
}

function maskLinks(
  evidence: RowEvidence,
  type: string,
  raceColumn: string,
  classColumn: string
): void {
  const { id, row, link } = evidence
  const raceMask = numeric(row[raceColumn])
  const classMask = numeric(row[classColumn])
  for (const race of playableRaces) {
    if (raceMask === 0 || (raceMask & (1 << (race - 1))) !== 0) {
      link(type, id, 'race', 'race', race, { raceMask, classMask })
    }
  }
  for (const playerClass of playableClasses) {
    if (classMask === 0 || (classMask & (1 << (playerClass - 1))) !== 0) {
      link(type, id, 'class', 'class', playerClass, { raceMask, classMask })
    }
  }
}

const tableDefinitions: Readonly<Record<string, TableDefinition>> = {
  item_template: entity(
    'item',
    'Item templates, requirements, equipment stats and use effects',
    ['entry'],
    {
      names: ['name'],
      summary(row) {
        return {
          quality: row.Quality,
          class: row.class,
          subclass: row.subclass,
          ...(row.class === 4 ? { armorSubclass: row.subclass } : {}),
          inventoryType: row.InventoryType,
          requiredLevel: row.RequiredLevel,
          itemLevel: row.ItemLevel
        }
      },
      refs: [
        ['itemset', 'item-set', 'item-set'],
        ['startquest', 'quest', 'starts'],
        ['RequiredSkill', 'skill-line', 'requires-skill'],
        ['requiredspell', 'spell', 'requires-spell'],
        ['RequiredReputationFaction', 'faction', 'requires-reputation'],
        ['PageText', 'page-text', 'page'],
        ['GemProperties', 'gem-properties', 'gem-properties'],
        ['socketBonus', 'enchant', 'socket-bonus'],
        ['HolidayId', 'holiday', 'holiday'],
        ['lockid', 'lock', 'lock'],
        ['RandomProperty', 'item-enchantment-group', 'possible-random-enchants'],
        ['RandomSuffix', 'item-enchantment-group', 'possible-random-suffixes']
      ],
      write: writeItem
    }
  ),
  creature_template: entity(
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
  ),
  quest_template: entity(
    'quest',
    'Quest text, objectives and guaranteed or choice rewards',
    ['ID'],
    {
      names: ['LogTitle'],
      summary(row) {
        return {
          questLevel: row.QuestLevel,
          minLevel: row.MinLevel,
          suggestedGroupSize: row.SuggestedGroupNum
        }
      },
      refs: [
        ['RewardTitle', 'title', 'title-reward'],
        ['RewardDisplaySpell', 'spell', 'display-reward-spell'],
        ['RewardSpell', 'spell', 'reward-spell'],
        ['RewardNextQuest', 'quest', 'reward-next-quest'],
        ['StartItem', 'item', 'provided-item'],
        ['RequiredFactionId1', 'faction', 'requires-reputation'],
        ['RequiredFactionId2', 'faction', 'requires-reputation']
      ],
      write: writeQuest
    }
  ),
  gameobject_template: entity(
    'game-object',
    'Game object identity, type-specific data and loot table',
    ['entry'],
    {
      names: ['name'],
      summary(row) {
        return {
          objectTypeId: row.type,
          objectType: typeof row.type === 'number' ? objectTypes[row.type] : undefined,
          displayId: row.displayId
        }
      },
      refs: [['displayId', 'game-object-display-info', 'display']],
      write: writeGameObject
    }
  ),
  creature: spawn('npc-spawn', 'npc'),
  gameobject: spawn('game-object-spawn', 'game-object'),
  creature_queststarter: questGiver('npc', 'starts'),
  creature_questender: questGiver('npc', 'ends'),
  gameobject_queststarter: questGiver('game-object', 'starts'),
  gameobject_questender: questGiver('game-object', 'ends'),
  creature_questitem: links(
    'Quest items associated with creature templates',
    ['CreatureEntry', 'Idx'],
    ({ row, link }) => {
      link('npc', row.CreatureEntry, 'quest-item', 'item', row.ItemId, { index: row.Idx })
    }
  ),
  gameobject_questitem: links(
    'Quest items associated with game object templates',
    ['GameObjectEntry', 'Idx'],
    ({ row, link }) => {
      link('game-object', row.GameObjectEntry, 'quest-item', 'item', row.ItemId, { index: row.Idx })
    }
  ),
  achievement_criteria_data: stagedRow(
    'achievement-criterion-condition',
    'Server achievement criteria conditions',
    ['criteria_id', 'type'],
    ['achievement-criteria', 'criteria_id', 'condition']
  ),
  achievement_reward: {
    ...entity('achievement-reward', 'Item, title and mail rewards for achievements', ['ID'], {
      names: ['Subject'],
      refs: [
        ['Sender', 'npc', 'mail-sender'],
        ['MailTemplateID', 'mail-template', 'mail-template']
      ]
    }),
    write({ id, row, link }) {
      link('achievement', id, 'reward', 'achievement-reward', id)
      link('achievement', id, 'title-reward', 'title', row.TitleA, { faction: 'alliance' })
      link('achievement', id, 'title-reward', 'title', row.TitleH, { faction: 'horde' })
      link('achievement', id, 'item-reward', 'item', row.ItemID, { mailSender: row.Sender })
    }
  },
  achievement_dbc: entity(
    'server-achievement',
    'Server-supplemental achievement definitions',
    ['ID'],
    {
      refs: [['refAchievement', 'achievement', 'references-achievement']]
    }
  ),
  npc_vendor: {
    ...entity(
      'vendor-stock',
      'NPC vendor stock, counts, restocking and extended costs',
      ['entry', 'item', 'ExtendedCost'],
      { refs: [['ExtendedCost', 'item-extended-cost', 'extended-cost']] }
    ),
    write({ id, row, link }) {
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
  ),
  conditions: {
    ...entity(
      'condition',
      'Server conditions including loot, gossip, quest and vendor restrictions',
      [
        'SourceTypeOrReferenceId',
        'SourceGroup',
        'SourceEntry',
        'SourceId',
        'ElseGroup',
        'ConditionTypeOrReference',
        'ConditionTarget',
        'ConditionValue1',
        'ConditionValue2',
        'ConditionValue3',
        'ConditionStringValue1'
      ],
      { names: ['Comment'], write: writeCondition }
    ),
    types: ['condition', 'condition-group']
  },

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
  ),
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
  ),
  creature_onkill_reputation: entity(
    'kill-reputation',
    'Faction reputation gained or lost from NPC kills',
    ['creature_id'],
    {
      write({ id, row, link }) {
        link('npc', id, 'kill-reputation', 'kill-reputation', id)
        for (let slot = 1; slot <= 2; slot += 1) {
          link('npc', id, 'kill-reputation', 'faction', row[`RewOnKillRepFaction${slot}`], {
            slot,
            value: row[`RewOnKillRepValue${slot}`],
            maximumStanding: row[`MaxStanding${slot}`],
            awardByTeam: row[`IsTeamAward${slot}`],
            teamDependent: row.TeamDependent
          })
        }
      }
    }
  ),
  reputation_reward_rate: stagedRow(
    'reputation-rate',
    'Server reputation rate modifiers by faction and source',
    ['faction'],
    ['faction', 'faction', 'reward-rate']
  ),
  reputation_spillover_template: entity(
    'reputation-spillover',
    'Reputation spillover between factions and maximum standings',
    ['faction'],
    {
      write({ id, row, link }) {
        link('faction', id, 'spillover', 'reputation-spillover', id)
        for (let slot = 1; slot <= 4; slot += 1) {
          link('faction', id, 'spillover', 'faction', row[`faction${slot}`], {
            slot,
            rate: row[`rate_${slot}`],
            maximumRank: row[`rank_${slot}`]
          })
        }
      }
    }
  ),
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
  ),
  playercreateinfo: entity(
    'character-start',
    'Starting positions by race and class',
    ['race', 'class'],
    {
      write(evidence) {
        classRaceLinks(evidence, 'character-start')
        const { id, row, link } = evidence
        if (row.map !== undefined && row.map !== null) {
          link('character-start', id, 'map', 'map', String(row.map))
        }
        link('character-start', id, 'zone', 'area', row.zone)
      }
    }
  ),
  playercreateinfo_action: entity(
    'starting-action',
    'Starting action bar slots by race and class',
    ['race', 'class', 'button'],
    {
      write(evidence) {
        classRaceLinks(evidence, 'starting-action')
        const { id, row, link } = evidence
        if (row.type === 0 || row.type === 128) {
          link('starting-action', id, 'action', row.type === 0 ? 'spell' : 'item', row.action)
        }
      }
    }
  ),
  playercreateinfo_item: entity(
    'starting-item',
    'Server additions or removals of starting equipment',
    ['race', 'class', 'itemid'],
    {
      refs: [['itemid', 'item', 'item']],
      write({ id, row, link }) {
        if (row.race === 0) {
          for (const race of playableRaces) {
            link('starting-item', id, 'race', 'race', race)
          }
        } else {
          link('starting-item', id, 'race', 'race', row.race)
        }
        if (row.class === 0) {
          for (const playerClass of playableClasses) {
            link('starting-item', id, 'class', 'class', playerClass)
          }
        } else {
          link('starting-item', id, 'class', 'class', row.class)
        }
      }
    }
  ),
  playercreateinfo_skills: entity(
    'starting-skill',
    'Starting skills and ranks by race and class mask',
    ['raceMask', 'classMask', 'skill'],
    {
      names: ['comment'],
      refs: [['skill', 'skill-line', 'skill']],
      write(evidence) {
        maskLinks(evidence, 'starting-skill', 'raceMask', 'classMask')
      }
    }
  ),
  playercreateinfo_spell_custom: entity(
    'starting-spell',
    'Supplemental starting spells by race and class mask',
    ['racemask', 'classmask', 'Spell'],
    {
      names: ['Note'],
      refs: [['Spell', 'spell', 'spell']],
      write(evidence) {
        maskLinks(evidence, 'starting-spell', 'racemask', 'classmask')
      }
    }
  ),
  playercreateinfo_cast_spell: entity(
    'starting-spell-cast',
    'Spells cast on character creation by race and class mask',
    ['raceMask', 'classMask', 'spell'],
    {
      names: ['note'],
      refs: [['spell', 'spell', 'spell']],
      write(evidence) {
        maskLinks(evidence, 'starting-spell-cast', 'raceMask', 'classMask')
      }
    }
  ),
  player_levelstats: entity(
    'character-level-stats',
    'Base character stats by race, class and level',
    ['race', 'class', 'level'],
    {
      write(evidence) {
        classRaceLinks(evidence, 'character-level-stats')
      }
    }
  ),
  player_classlevelstats: stagedRow(
    'class-level-stats',
    'Base health and mana by class and level',
    ['class', 'level'],
    ['class', 'class', 'level-stats']
  ),
  player_xp_for_level: entity(
    'level-experience',
    'Experience required to progress to the next level',
    ['Level']
  ),
  exploration_basexp: entity('exploration-experience', 'Base exploration experience by level', [
    'level'
  ]),
  pet_levelstats: stagedRow(
    'pet-level-stats',
    'Pet stats by creature template and level',
    ['creature_entry', 'level'],
    ['npc', 'creature_entry', 'pet-level-stats']
  ),
  pet_name_generation: entity(
    'pet-name-fragment',
    'Generated names by pet creature entry',
    ['id'],
    { names: ['word'], refs: [['entry', 'npc', 'creature']] }
  ),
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
  ),
  skill_discovery_template: stagedRow(
    'skill-discovery',
    'Recipes discoverable after using a skill or discovery spell',
    ['spellId', 'reqSpell'],
    ['spell', 'spellId', 'discovery'],
    [['reqSpell', 'spell', 'trigger-spell']]
  ),
  skill_extra_item_template: stagedRow(
    'crafting-extra-items',
    'Crafting specialization and extra product chance',
    ['spellId'],
    ['spell', 'spellId', 'bonus-products'],
    [['requiredSpecialization', 'spell', 'requires-specialization']]
  ),
  skill_perfect_item_template: stagedRow(
    'crafting-perfect-item',
    'Crafting chance of a perfect product with a specialization',
    ['spellId'],
    ['spell', 'spellId', 'perfect-product'],
    [
      ['requiredSpecialization', 'spell', 'requires-specialization'],
      ['perfectItemType', 'item', 'product']
    ]
  ),
  skill_fishing_base_level: stagedRow(
    'fishing-skill',
    'Base fishing skill by zone or area',
    ['entry'],
    ['area', 'entry', 'fishing-skill']
  ),
  item_enchantment_template: {
    ...entity(
      'item-enchantment-option',
      'Weighted random enchants on an item property or suffix group',
      ['entry', 'ench']
    ),
    types: ['item-enchantment-option', 'item-enchantment-group'],
    write({ id, row, group, link }) {
      const entry = String(row.entry)
      group('item-enchantment-group', entry, `Item enchantment group ${entry}`, `entry=${entry}`)
      link('item-enchantment-group', entry, 'option', 'item-enchantment-option', id)
    }
  },
  item_set_names: entity(
    'item-name-reference',
    'Server English item names and inventory types used for set items',
    ['entry'],
    {
      names: ['name'],
      refs: [['entry', 'item', 'item']]
    }
  ),
  spell_dbc: entity('server-spell', 'TrinityCore supplemental server spell definitions', ['Id'], {
    names: ['SpellName'],
    summary() {
      return { origin: 'TrinityCore spell_dbc' }
    },
    write({ id, row, link }) {
      for (let slot = 1; slot <= 3; slot += 1) {
        link('server-spell', id, 'effect-item', 'item', row[`EffectItemType${slot}`], { slot })
        link('server-spell', id, 'triggers', 'spell', row[`EffectTriggerSpell${slot}`], { slot })
      }
    }
  }),
  spelldifficulty_dbc: entity(
    'server-spell-difficulty',
    'Supplemental server spell variants by difficulty',
    ['id'],
    {
      write({ id, row, link }) {
        for (let slot = 0; slot < 4; slot += 1) {
          link('server-spell-difficulty', id, 'spell', 'spell', row[`spellid${slot}`], {
            difficulty: slot
          })
        }
      }
    }
  ),
  spell_required: links(
    'Prerequisite spells required for learning a spell',
    ['spell_id', 'req_spell'],
    ({ row, link }) => {
      link('spell', row.spell_id, 'requires-spell', 'spell', row.req_spell)
    }
  ),
  spell_learn_spell: links(
    'Spells learned when another spell is learned or cast',
    ['entry', 'SpellID'],
    ({ row, link }) => {
      link('spell', row.entry, 'teaches-spell', 'spell', row.SpellID, { active: row.Active })
    }
  ),
  spell_ranks: links(
    'Server-defined spell rank chains',
    ['first_spell_id', 'rank'],
    ({ row, link }) => {
      link('spell', row.first_spell_id, 'rank', 'spell', row.spell_id, { rank: row.rank })
    }
  ),
  spell_linked_spell: links(
    'Spells triggered or removed in response to another spell',
    ['spell_trigger', 'spell_effect', 'type'],
    ({ row, link }) => {
      link(
        'spell',
        Math.abs(numeric(row.spell_trigger)),
        'linked-spell',
        'spell',
        Math.abs(numeric(row.spell_effect)),
        row
      )
    }
  ),
  spell_area: stagedRow(
    'spell-area-rule',
    'Quest, area, aura and race restrictions for spells',
    ['spell', 'area', 'quest_start', 'aura_spell', 'racemask', 'gender'],
    ['spell', 'spell', 'area-rule'],
    [
      ['area', 'area', 'area'],
      ['quest_start', 'quest', 'quest-start'],
      ['quest_end', 'quest', 'quest-end']
    ]
  ),
  spell_target_position: stagedRow(
    'spell-destination',
    'Map and coordinates for server-directed spell targets',
    ['ID', 'EffectIndex'],
    ['spell', 'ID', 'destination']
  ),
  spell_pet_auras: stagedRow(
    'spell-pet-aura',
    'Pet aura effects of player spells',
    ['spell', 'effectId', 'pet'],
    ['spell', 'spell', 'pet-aura'],
    [
      ['pet', 'npc', 'pet'],
      ['aura', 'spell', 'aura']
    ]
  ),
  spell_enchant_proc_data: stagedRow(
    'enchant-proc',
    'Server conditions and probability for enchantment effects',
    ['EnchantID'],
    ['enchant', 'EnchantID', 'proc-rules']
  ),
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
  ),
  gameobject_template_addon: stagedRow(
    'game-object-template-settings',
    'Game object template faction, flags, money and art kits',
    ['entry'],
    ['game-object', 'entry', 'settings'],
    [['faction', 'faction-template', 'faction-template']]
  ),
  gameobject_overrides: stagedRow(
    'game-object-spawn-settings',
    'Faction and flag overrides for game object spawns',
    ['spawnId'],
    ['game-object-spawn', 'spawnId', 'settings'],
    [['faction', 'faction-template', 'faction-template']]
  ),
  quest_template_addon: stagedRow(
    'quest-settings',
    'Server quest prerequisites, chaining and skill requirements',
    ['ID'],
    ['quest', 'ID', 'settings'],
    [
      ['SourceSpellID', 'spell', 'provided-spell'],
      ['RewardMailTemplateID', 'mail-template', 'reward-mail'],
      ['RequiredSkillID', 'skill-line', 'requires-skill'],
      ['RequiredMinRepFaction', 'faction', 'minimum-reputation'],
      ['RequiredMaxRepFaction', 'faction', 'maximum-reputation'],
      ['BreadcrumbForQuestId', 'quest', 'breadcrumb-for']
    ]
  ),
  quest_details: stagedRow(
    'quest-details',
    'Quest offer emotes and timing',
    ['ID'],
    ['quest', 'ID', 'details']
  ),
  quest_offer_reward: stagedRow(
    'quest-reward-dialogue',
    'English quest completion and reward dialogue',
    ['ID'],
    ['quest', 'ID', 'reward-dialogue'],
    [],
    ['RewardText']
  ),
  quest_request_items: stagedRow(
    'quest-progress-dialogue',
    'English quest progress dialogue and emotes',
    ['ID'],
    ['quest', 'ID', 'progress-dialogue'],
    [],
    ['CompletionText']
  ),
  quest_greeting: entity(
    'quest-greeting',
    'English quest greetings for creatures and game objects',
    ['ID', 'Type'],
    {
      names: ['Greeting'],
      write({ id, row, link }) {
        if (row.Type === 0 || row.Type === 1) {
          link(
            row.Type === 0 ? 'npc' : 'game-object',
            row.ID,
            'quest-greeting',
            'quest-greeting',
            id
          )
        }
      }
    }
  ),
  quest_mail_sender: links('NPC senders of quest reward mail', ['QuestId'], ({ row, link }) => {
    link('quest', row.QuestId, 'reward-mail-sender', 'npc', row.RewardMailSenderEntry)
  }),
  quest_poi: stagedRow(
    'quest-point-of-interest',
    'Quest objective map markers and world-map areas',
    ['QuestID', 'id'],
    ['quest', 'QuestID', 'map-marker'],
    [['WorldMapAreaId', 'world-map-area', 'world-map-area']]
  ),
  quest_poi_points: entity(
    'quest-point-coordinate',
    'Coordinates defining quest objective map marker outlines',
    ['QuestID', 'Idx1', 'Idx2'],
    {
      write({ id, row, link }) {
        link(
          'quest-point-of-interest',
          `${row.QuestID}:${row.Idx1}`,
          'coordinate',
          'quest-point-coordinate',
          id
        )
      }
    }
  ),
  quest_pool_template: entity('quest-pool', 'Random quest pool and active count', ['poolId'], {
    names: ['description']
  }),
  quest_pool_members: links(
    'Quests available from rotating quest pools',
    ['questId'],
    ({ row, link }) => {
      link('quest-pool', row.poolId, 'quest', 'quest', row.questId, {
        poolIndex: row.poolIndex,
        description: row.description
      })
    }
  ),
  waypoint_data: {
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
  },
  gameobject_addon: stagedRow(
    'game-object-placement-settings',
    'Parent rotation and invisibility settings for a game object placement',
    ['guid'],
    ['game-object-spawn', 'guid', 'placement-settings']
  ),
  game_weather: stagedRow(
    'zone-weather',
    'Seasonal rain, snow and storm probabilities by zone',
    ['zone'],
    ['area', 'zone', 'weather']
  ),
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
  },
  mail_level_reward: entity(
    'level-mail-reward',
    'Mail rewards for reaching a level by race mask',
    ['level', 'raceMask'],
    {
      refs: [
        ['mailTemplateId', 'mail-template', 'mail-template'],
        ['senderEntry', 'npc', 'sender']
      ],
      write({ id, row, link }) {
        const mask = numeric(row.raceMask)
        for (const race of playableRaces) {
          if ((mask & (1 << (race - 1))) !== 0) {
            link('race', race, 'level-mail-reward', 'level-mail-reward', id, { level: row.level })
          }
        }
      }
    }
  ),
  player_factionchange_achievement: factionChange('achievement'),
  player_factionchange_items: factionChange('item'),
  player_factionchange_quests: factionChange('quest'),
  player_factionchange_reputations: factionChange('faction'),
  player_factionchange_spells: factionChange('spell'),
  player_factionchange_titles: factionChange('title'),
  player_totem_model: stagedRow(
    'race-totem-model',
    'Totem creature display model by race and totem slot',
    ['TotemSlot', 'RaceId'],
    ['race', 'RaceId', 'totem-model'],
    [['DisplayId', 'creature-display-info', 'display']]
  ),
  spell_bonus_data: stagedRow(
    'spell-coefficients',
    'Server spell and attack power scaling values',
    ['entry'],
    ['spell', 'entry', 'coefficients'],
    [],
    ['comments']
  ),
  spell_threat: stagedRow(
    'spell-threat',
    'Flat, percentage and attack power threat modifiers',
    ['entry'],
    ['spell', 'entry', 'threat']
  ),
  spell_proc: entity(
    'spell-proc-rule',
    'Server proc conditions, charges, chance and cooldown by spell',
    ['SpellId'],
    {
      write({ id, row, link }) {
        const spell = numeric(row.SpellId)
        link('spell', Math.abs(spell), 'proc-rule', 'spell-proc-rule', id, { allRanks: spell < 0 })
      }
    }
  ),
  spell_group: {
    ...links(
      'Spell memberships and nested groups for stacking rules',
      ['id', 'spell_id'],
      ({ row, group, link }) => {
        const id = String(row.id)
        const spell = numeric(row.spell_id)
        group('spell-group', id, `Spell group ${id}`, `spell_group[id=${id}]`)
        link('spell-group', id, 'member', spell < 0 ? 'spell-group' : 'spell', Math.abs(spell))
      }
    ),
    types: ['spell-group']
  },
  spell_group_stack_rules: stagedRow(
    'spell-stack-rule',
    'Server stacking behavior by spell group',
    ['group_id'],
    ['spell-group', 'group_id', 'stack-rule']
  ),
  ...Object.fromEntries(lootTables.map((table) => [table, lootTable(table)]))
}

export const worldTables: Readonly<Record<string, { purpose: string; types: string[] }>> =
  tableDefinitions

export function createWorldRowWriter(
  writer: CatalogWriter
): (table: string, row: WorldRow) => void {
  const groups = new Set<string>()

  return function writeWorldRow(table: string, row: WorldRow): void {
    if (!Object.hasOwn(tableDefinitions, table)) {
      return
    }
    const definition = tableDefinitions[table]
    const key = keyFrom(row, table, definition.key)
    const keyFields = definition.key.map((field) => `${field}=${row[field]}`)
    const locator = `${table}[${keyFields.join(',')}]`
    const source = `tdb:${table}`
    const { entity: type } = definition
    const id = type === 'loot-entry' ? lootId(table, key) : key
    const evidence: RowEvidence = {
      table,
      row,
      id,
      link(fromType, fromId, relation, toType, toId, fields) {
        if (present(fromId) && present(toId)) {
          writer.link({
            fromType,
            fromId: String(fromId),
            relation,
            toType,
            toId: String(toId),
            source,
            detail: { locator, ...fields }
          })
        }
      },
      group(groupType, groupId, name, groupLocator) {
        const groupKey = `${groupType}:${groupId}`
        if (groups.has(groupKey)) {
          return false
        }
        groups.add(groupKey)
        writer.record({ type: groupType, id: groupId, name, source, locator: groupLocator })
        return true
      }
    }

    if (type) {
      writer.record({
        type,
        id,
        name: nameFrom(row, definition.names ?? []) ?? `${type} ${id}`,
        source,
        locator,
        summary: definition.summary?.(row),
        detail: row
      })
      for (const [field, target, relation] of definition.refs ?? []) {
        evidence.link(type, id, relation, target, row[field])
      }
    }
    definition.write?.(evidence)
  }
}
