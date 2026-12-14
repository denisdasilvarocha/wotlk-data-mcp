import { spellFacts } from '../src/gameplay-spell.ts'
import { createWriter } from '../src/storage.ts'
import { dbc } from './fixtures/gameplay.ts'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vite-plus/test'

describe('spell gameplay durations', () => {
  it('keeps the triggered stun and tooltip reference separate from the parent spell', () => {
    using db = new DatabaseSync(':memory:')
    const writer = createWriter(db)
    const charge = dbc(writer, 'spell', '100', 'Charge', {
      DurationIndex: 0,
      CastingTimeIndex: 65,
      NameSubtext_lang: 'Rank 1',
      Effect: [96, 36, 64],
      EffectAura: [0, 0, 0],
      EffectTriggerSpell: [0, 97, 7922],
      Description_lang: 'Charges the target for $7922d. An unrelated effect does $7923s1 damage.',
      AuraDescription_lang: 'Forbearance lasts for $/2;25771d.'
    })
    const stun = dbc(writer, 'spell', '7922', 'Charge Stun', {
      DurationIndex: 65,
      Effect: [6, 0, 0],
      EffectAura: [12, 0, 0],
      Description_lang: 'Stuns for $7922d.'
    })
    dbc(writer, 'spell-duration', '65', 'SpellDuration #65', {
      Duration: 1500,
      DurationPerLevel: 0,
      MaxDuration: 1500
    })
    dbc(writer, 'spell', '25771', 'Forbearance', { DurationIndex: 11 })

    expect(spellFacts(db, charge)).toMatchObject({
      spellId: '100',
      name: 'Charge',
      rank: 'Rank 1',
      duration: { kind: 'none', index: 0 },
      durationReferenceCount: 2,
      effects: [
        { slot: 1, name: 'charge' },
        { slot: 2, name: 'learn spell' },
        { slot: 3, triggerSpellId: '7922' }
      ],
      durationReferences: [
        {
          spellId: '7922',
          name: 'Charge Stun',
          effectTriggerSlots: [3],
          tooltipDuration: true,
          duration: { kind: 'fixed', seconds: 1.5, index: 65, locator: 'spell-duration#65' }
        },
        {
          spellId: '25771',
          name: 'Forbearance',
          effectTriggerSlots: [],
          tooltipDuration: true,
          duration: { kind: 'unavailable', index: 11 }
        }
      ]
    })
    expect(spellFacts(db, stun)).toMatchObject({
      durationReferenceCount: 0,
      effects: [{ slot: 1, name: 'apply aura', aura: { id: 12, name: 'stun' } }]
    })
  })

  it('preserves scaling, indefinite durations, and contradictory DBC fields', () => {
    using db = new DatabaseSync(':memory:')
    const writer = createWriter(db)
    dbc(writer, 'spell-duration', '285', 'Scaled', {
      Duration: 1000,
      DurationPerLevel: 0,
      MaxDuration: 6000
    })
    dbc(writer, 'spell-duration', '21', 'Infinite', {
      Duration: -1,
      DurationPerLevel: 0,
      MaxDuration: -1
    })
    dbc(writer, 'spell-duration', '2', 'Inconsistent', {
      Duration: 300000010,
      DurationPerLevel: 200,
      MaxDuration: 30000
    })
    const scaled = dbc(writer, 'spell', '8643', 'Kidney Shot', {
      DurationIndex: 285,
      AttributesEx: 0x400000
    })
    const infinite = dbc(writer, 'spell', '5215', 'Prowl', { DurationIndex: 21 })
    const inconsistent = dbc(writer, 'spell', '5', 'Contradictory data', { DurationIndex: 2 })

    expect(spellFacts(db, scaled)?.duration).toMatchObject({
      kind: 'scaled',
      baseSeconds: 1,
      maxSeconds: 6,
      perLevelSeconds: 0,
      comboPointSeconds: [
        { points: 1, seconds: 2 },
        { points: 2, seconds: 3 },
        { points: 3, seconds: 4 },
        { points: 4, seconds: 5 },
        { points: 5, seconds: 6 }
      ]
    })
    expect(spellFacts(db, infinite)?.duration).toMatchObject({ kind: 'infinite', index: 21 })
    expect(spellFacts(db, inconsistent)?.duration).toMatchObject({
      kind: 'inconsistent',
      baseSeconds: 300000.01,
      maxSeconds: 30,
      perLevelSeconds: 0.2
    })
  })
})
