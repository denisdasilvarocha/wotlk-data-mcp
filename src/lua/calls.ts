import type { Call } from './sources.ts'

type Parameter = Call['parameters'][number]

export function documentation(values: Call['returns']): 'documented' | 'unknown' {
  return values.length ? 'documented' : 'unknown'
}

function parametersInSignature(
  signature: string,
  id: string,
  parameters: Parameter[]
): (Parameter & { optionalEvidence?: string })[] {
  if (!signature.includes('[')) {
    return parameters
  }
  const [call, alternative] = signature.matchAll(new RegExp(`\\b${id}\\(([^()]*)\\)`, 'g'))
  const syntax = call?.[1]
  if (alternative || !syntax?.includes('[') || /\bor\b/.test(syntax)) {
    return parameters
  }
  const optional = new Set<string>()
  let depth = 0
  for (const token of syntax.match(/\[|\]|[A-Za-z_]\w*|\.\.\./g) ?? []) {
    if (token === '[') {
      depth++
    } else if (token === ']') {
      depth--
    } else if (depth > 0) {
      optional.add(token)
    }
  }
  return parameters.map((parameter) =>
    !parameter.optional && optional.has(parameter.name)
      ? { ...parameter, optional: true, optionalEvidence: 'brackets in the documented signature' }
      : parameter
  )
}

export function callDetail(call: Call, id: string): Record<string, unknown> {
  return {
    description: call.description,
    signature: call.signature,
    parameters: parametersInSignature(call.signature, id, call.parameters),
    returns: call.returns,
    documentation: {
      parameters: documentation(call.parameters),
      returns: documentation(call.returns)
    }
  }
}
