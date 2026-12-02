import { entity, links, numeric, stagedRow } from './shared.ts'

import type { RowEvidence, TableDefinition } from './shared.ts'

function questGiver(type: string, relation: string): TableDefinition {
  return links(`Quest ${relation} for ${type} templates`, ['id', 'quest'], ({ row, link }) => {
    link(type, row.id, relation, 'quest', row.quest)
  })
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

export const questTemplate = entity(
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
)

export const questSourceTables = {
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
  )
} satisfies Record<string, TableDefinition>

export const questDetailTables = {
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
  )
} satisfies Record<string, TableDefinition>
