import type { Draw, Entry } from './types'

export interface Keeper {
  id: string
  /** fixo: só joga no gol. time: sai do próprio time. fora: vem do time que espera. */
  from: 'fixo' | 'time' | 'fora'
}

/** Jogadores de linha por time quando são 3 times. */
const LINE = 6

/**
 * Diz quem vai para o gol de cada lado. Quem só quer ser goleiro tem
 * preferência; sem ele, vai quem foi menos vezes, e o sorteio desempata.
 */
export function keepersFor(draw: Draw, entries: Entry[], pair: [number, number]): [Keeper | null, Keeper | null] {
  const byId = new Map(entries.map((e) => [e.id, e]))
  const turns = (id: string) => draw.goal_turns[id] ?? 0
  const order = (id: string) => draw.turn_order.indexOf(id)
  const queue = (ids: string[]) => [...ids].sort((a, b) => turns(a) - turns(b) || order(a) - order(b))

  if (draw.teams.length === 2)
    return pair.map((t) => {
      const fixed = draw.teams[t].find((id) => byId.get(id)?.position === 'goleiro')
      if (fixed) return { id: fixed, from: 'fixo' }
      const next = queue(draw.teams[t])[0]
      return next ? { id: next, from: 'time' } : null
    }) as [Keeper | null, Keeper | null]

  const outside = queue(draw.teams.flatMap((t, i) => (pair.includes(i) ? [] : t)))
  const fixed = [...draw.keepers]
  // Time com gente sobrando na linha usa o próprio rodízio e poupa os fixos.
  const own = pair.map((t) => draw.teams[t].length > LINE)
  return pair.map((t, side) => {
    if (own[side]) return { id: queue(draw.teams[t])[0], from: 'time' }
    const f = fixed.shift()
    if (f) return { id: f, from: 'fixo' }
    const o = outside.shift()
    return o ? { id: o, from: 'fora' } : null
  }) as [Keeper | null, Keeper | null]
}
