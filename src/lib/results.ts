import { GRADES, type Entry, type Match, type Round, type StatKey, type Stats } from './types'

export const clock = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** Quanto já rodou, com o relógio do servidor: `skew` é a diferença dele para o do aparelho. */
export const elapsed = (r: Round, skew: number, now = Date.now()) =>
  r.elapsed_ms + (r.running_since ? Math.max(0, now + skew - Date.parse(r.running_since)) : 0)

export const doneRounds = (m: Match) => (m.rounds ?? []).filter((r) => r.ended)
export const lineup = (m: Match, r: Round) => m.lineups?.[r.draw_id] ?? []

export interface Row { team: number; games: number; wins: number; draws: number; losses: number; for: number; against: number }

/** Classificação dos times, do melhor para o pior: 3 pontos por vitória, depois saldo e gols. */
export function standings(m: Match): Row[] {
  const rounds = doneRounds(m)
  const count = Math.max(m.draw?.teams.length ?? 0, ...rounds.map((r) => lineup(m, r).length), 2)
  const rows: Row[] = Array.from({ length: count }, (_, team) => ({ team, games: 0, wins: 0, draws: 0, losses: 0, for: 0, against: 0 }))
  for (const r of rounds)
    for (const [t, own, other] of [[r.a, r.score_a, r.score_b], [r.b, r.score_b, r.score_a]]) {
      const x = rows[t]
      x.games++
      x.for += own
      x.against += other
      if (own > other) x.wins++
      else if (own < other) x.losses++
      else x.draws++
    }
  const pts = (x: Row) => x.wins * 3 + x.draws
  return rows.sort((a, b) => pts(b) - pts(a) || b.for - b.against - (a.for - a.against) || b.for - a.for || a.team - b.team)
}
export const balance = (r: Row) => { const n = r.for - r.against; return n > 0 ? `+${n}` : String(n) }

export const STAT_LABELS: { id: StatKey; label: string }[] = [
  { id: 'goals', label: 'Gols' }, { id: 'assists', label: 'Assistências' }, ...GRADES,
]

/** Quem foi melhor em cada quesito. Empate mostra todo mundo. */
export function bests(m: Match): { id: StatKey; label: string; value: number; who: Entry[] }[] {
  return STAT_LABELS.flatMap(({ id, label }) => {
    const with_ = m.entries.map((e) => ({ e, v: m.stats?.[e.id]?.[id] ?? 0 }))
    const value = Math.max(0, ...with_.map((x) => x.v))
    return value ? [{ id, label, value, who: with_.filter((x) => x.v === value).map((x) => x.e) }] : []
  })
}

/** Soma de gols e assistências ou média das notas de um time. Null quando ninguém preencheu. */
export function teamStat(m: Match, ids: string[], id: StatKey): number | null {
  const v = ids.map((x) => m.stats?.[x]?.[id as keyof Stats] as number | null | undefined).filter((x): x is number => typeof x === 'number')
  if (!v.length) return null
  const sum = v.reduce((a, b) => a + b, 0)
  return id === 'goals' || id === 'assists' ? sum : sum / v.length
}

const dec = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 })
export const number = (n: number) => dec.format(n)
