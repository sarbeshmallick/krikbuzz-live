// Compare numeric tokens in values, never digits embedded in JSON field names.
function tokens(text:string) {
  return text.normalize('NFKC').match(/[-+]?\d+(?:[.,]\d+)*(?:e[+-]?\d+)?/gi) ?? []
}

export function numbersVerified(text:string, facts:unknown) {
  const values = new Set<string>()
  function collect(value:unknown) {
    if (typeof value === 'number' || typeof value === 'string') {
      for (const token of tokens(String(value))) values.add(token)
    } else if (value && typeof value === 'object') {
      for (const item of Object.values(value)) collect(item)
    }
  }
  collect(facts)
  return tokens(text).every(token=>values.has(token))
}

// A true number attached to the wrong player would pass numeric verification.
// Allow synthesis from complete verified clauses, preserving their associations.
export function verifiedText(text:string, clauses:string[]) {
  const allowed = new Set(clauses)
  return numbersVerified(text,clauses) && text.split(' | ').every(part=>allowed.has(part))
}
