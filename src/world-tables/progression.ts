import { entity, links, numeric, stagedRow } from './shared.ts'

import type { RowEvidence, TableDefinition } from './shared.ts'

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

export const achievementTables = {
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
    write({ id, row, link }): void {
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
  )
} satisfies Record<string, TableDefinition>

export const reputationTables = {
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
  )
} satisfies Record<string, TableDefinition>

export const characterProgressionTables = {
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
