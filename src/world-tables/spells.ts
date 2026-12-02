import { entity, links, numeric, stagedRow } from './shared.ts'

import type { TableDefinition } from './shared.ts'

export const spellDefinitionTables = {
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
  )
} satisfies Record<string, TableDefinition>

export const spellRuleTables = {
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
  )
} satisfies Record<string, TableDefinition>
