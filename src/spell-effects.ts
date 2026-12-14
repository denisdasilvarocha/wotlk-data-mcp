export interface SpellEffect {
  slot: number
  effectId: number
  name?: string
  aura?: { id: number; name?: string }
  mechanicId?: number
  triggerSpellId?: string
}

const effectNames: Partial<Record<number, string>> = {
  2: 'school damage',
  3: 'dummy',
  6: 'apply aura',
  10: 'heal',
  28: 'summon',
  35: 'apply area aura to party',
  36: 'learn spell',
  57: 'learn pet spell',
  64: 'trigger spell',
  65: 'apply area aura to raid',
  68: 'interrupt cast',
  77: 'script effect',
  96: 'charge',
  119: 'apply area aura to pets',
  128: 'apply area aura to friendly targets',
  129: 'apply area aura to enemies',
  142: 'trigger spell with value',
  143: 'apply area aura to owner',
  149: 'charge destination',
  151: 'trigger spell'
}

const auraNames: Partial<Record<number, string>> = {
  2: 'possess',
  3: 'periodic damage',
  5: 'confuse',
  6: 'charm',
  7: 'fear',
  8: 'periodic heal',
  12: 'stun',
  16: 'stealth',
  18: 'invisibility',
  23: 'periodically trigger spell',
  25: 'pacify',
  26: 'root',
  27: 'silence',
  31: 'increase movement speed',
  33: 'decrease movement speed',
  36: 'shapeshift',
  56: 'transform',
  60: 'pacify and silence',
  67: 'disarm',
  78: 'mounted',
  254: 'disarm off hand',
  278: 'disarm ranged'
}

export function positiveId(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined
}

export function effects(fields: Record<string, unknown> | undefined): SpellEffect[] {
  if (!Array.isArray(fields?.Effect)) {
    return []
  }
  const { Effect, EffectAura, EffectMechanic, EffectTriggerSpell } = fields
  const result: SpellEffect[] = []
  for (const [index, effect] of Effect.slice(0, 3).entries()) {
    const effectId = positiveId(effect)
    if (effectId === undefined) {
      continue
    }
    const auraId = positiveId(Array.isArray(EffectAura) ? EffectAura[index] : undefined)
    const mechanicId = positiveId(Array.isArray(EffectMechanic) ? EffectMechanic[index] : undefined)
    const triggerId = positiveId(
      Array.isArray(EffectTriggerSpell) ? EffectTriggerSpell[index] : undefined
    )
    result.push({
      slot: index + 1,
      effectId,
      name: effectNames[effectId],
      ...(auraId === undefined ? {} : { aura: { id: auraId, name: auraNames[auraId] } }),
      mechanicId,
      ...(triggerId === undefined || effectId === 36 || effectId === 57
        ? {}
        : { triggerSpellId: String(triggerId) })
    })
  }
  return result
}
