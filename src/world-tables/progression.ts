import { entity, stagedRow } from './shared.ts'

import type { TableDefinition } from './shared.ts'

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
