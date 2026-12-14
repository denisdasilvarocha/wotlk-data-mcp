import { entity, links, numeric, stagedRow } from './shared.ts'

import type { TableDefinition } from './shared.ts'

const playableRaces = [1, 2, 3, 4, 5, 6, 7, 8, 10, 11]
const playableClasses = [1, 2, 3, 4, 5, 6, 7, 8, 9, 11]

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

const characterRefs: TableDefinition['refs'] = [
  ['race', 'race', 'race'],
  ['class', 'class', 'class']
]

function maskedStart(
  type: string,
  purpose: string,
  key: [raceColumn: string, classColumn: string, targetColumn: string],
  reference: [type: string, relation: string],
  name: string
): TableDefinition {
  const [raceColumn, classColumn, targetColumn] = key
  return entity(type, purpose, key, {
    names: [name],
    refs: [[targetColumn, ...reference]],
    write({ id, row, link }) {
      const raceMask = numeric(row[raceColumn])
      const classMask = numeric(row[classColumn])
      const masks = { raceMask, classMask }
      for (const race of playableRaces) {
        if (raceMask === 0 || (raceMask & (1 << (race - 1))) !== 0) {
          link(type, id, 'race', 'race', race, masks)
        }
      }
      for (const playerClass of playableClasses) {
        if (classMask === 0 || (classMask & (1 << (playerClass - 1))) !== 0) {
          link(type, id, 'class', 'class', playerClass, masks)
        }
      }
    }
  })
}

export const characterProgressionTables = {
  playercreateinfo: entity(
    'character-start',
    'Starting positions by race and class',
    ['race', 'class'],
    {
      refs: characterRefs,
      write({ id, row, link }) {
        link('character-start', id, 'map', 'map', row.map?.toString())
        link('character-start', id, 'zone', 'area', row.zone)
      }
    }
  ),
  playercreateinfo_action: entity(
    'starting-action',
    'Starting action bar slots by race and class',
    ['race', 'class', 'button'],
    {
      refs: characterRefs,
      write({ id, row, link }) {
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
        for (const race of row.race === 0 ? playableRaces : [row.race]) {
          link('starting-item', id, 'race', 'race', race)
        }
        for (const playerClass of row.class === 0 ? playableClasses : [row.class]) {
          link('starting-item', id, 'class', 'class', playerClass)
        }
      }
    }
  ),
  playercreateinfo_skills: maskedStart(
    'starting-skill',
    'Starting skills and ranks by race and class mask',
    ['raceMask', 'classMask', 'skill'],
    ['skill-line', 'skill'],
    'comment'
  ),
  playercreateinfo_spell_custom: maskedStart(
    'starting-spell',
    'Supplemental starting spells by race and class mask',
    ['racemask', 'classmask', 'Spell'],
    ['spell', 'spell'],
    'Note'
  ),
  playercreateinfo_cast_spell: maskedStart(
    'starting-spell-cast',
    'Spells cast on character creation by race and class mask',
    ['raceMask', 'classMask', 'spell'],
    ['spell', 'spell'],
    'note'
  ),
  player_levelstats: entity(
    'character-level-stats',
    'Base character stats by race, class and level',
    ['race', 'class', 'level'],
    { refs: characterRefs }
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
  )
} satisfies Record<string, TableDefinition>

export const characterExtraTables = {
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
  )
} satisfies Record<string, TableDefinition>
