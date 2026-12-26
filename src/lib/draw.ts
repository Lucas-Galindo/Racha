import type { Position } from './types'

export interface DrawPlayer {
  id: string
  /** Pode ter casas decimais: o nível calculado anda aos poucos. */
  stars: number
  position: Position
}

export interface DrawResult {
  teams: string[][]
  /** Goleiros fixos que ficam fora dos times. Só existe com 3 times. */
  keepers: string[]
  /** Ordem sorteada que desempata o revezamento no gol. */
  turn_order: string[]
}

type Rng = () => number

function shuffle<T>(items: readonly T[], rng: Rng): T[] {
  const a = [...items]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

const spread = (v: number[]) => Math.max(...v) - Math.min(...v)
const FIELD: Position[] = ['defesa', 'meio', 'ataque']

/**
 * Quanto menor, mais parelho. A ordem de importância é: goleiros separados,
 * soma de estrelas, craques e iniciantes espalhados e, por fim, posições.
 */
export function cost(teams: DrawPlayer[][]): number {
  const size = Math.max(...teams.map((t) => t.length))
  // Média vezes o tamanho, para um time com um jogador a menos não parecer fraco.
  const strength = teams.map((t) => (t.reduce((s, p) => s + p.stars, 0) / t.length) * size)
  const count = (f: (p: DrawPlayer) => boolean) => spread(teams.map((t) => t.filter(f).length))
  const over = (n: number) => Math.max(0, n - 1)
  return (
    1000 * over(count((p) => p.position === 'goleiro')) +
    10 * spread(strength) +
    6 * over(count((p) => p.stars >= 4.5)) +
    3 * over(count((p) => p.stars <= 1.5)) +
    FIELD.reduce((s, pos) => s + 4 * over(count((p) => p.position === pos)), 0)
  )
}

/** Fração de duplas que continuam juntas em relação ao sorteio anterior. */
export function similarity(teams: string[][], previous: string[][]): number {
  const team = new Map(previous.flatMap((t, i) => t.map((id) => [id, i] as const)))
  let same = 0
  let total = 0
  for (const t of teams)
    for (let i = 0; i < t.length; i++)
      for (let j = i + 1; j < t.length; j++) {
        const a = team.get(t[i])
        if (a === undefined || !team.has(t[j])) continue
        total++
        if (a === team.get(t[j])) same++
      }
  return total ? same / total : 0
}

/** Troca duplas entre times enquanto isso deixar o jogo mais parelho. */
function improve(teams: DrawPlayer[][]): number {
  let best = cost(teams)
  for (let changed = true; changed; ) {
    changed = false
    for (let a = 0; a < teams.length; a++)
      for (let b = a + 1; b < teams.length; b++)
        for (let i = 0; i < teams[a].length; i++)
          for (let j = 0; j < teams[b].length; j++) {
            ;[teams[a][i], teams[b][j]] = [teams[b][j], teams[a][i]]
            const c = cost(teams)
            if (c < best - 1e-9) {
              best = c
              changed = true
            } else [teams[a][i], teams[b][j]] = [teams[b][j], teams[a][i]]
          }
  }
  return best
}

export function drawTeams(
  players: DrawPlayer[],
  previous: string[][] = [],
  rng: Rng = Math.random,
  rounds = 80,
): DrawResult {
  const teamCount = players.length > 14 ? 3 : 2
  // Com 3 times, até 2 goleiros ficam fixos no gol e não entram no rodízio.
  const keepers =
    teamCount === 3 ? shuffle(players.filter((p) => p.position === 'goleiro'), rng).slice(0, 2) : []
  const pool = players.filter((p) => !keepers.includes(p))

  const found = new Map<string, { teams: string[][]; cost: number }>()
  for (let r = 0; r < rounds; r++) {
    const teams: DrawPlayer[][] = Array.from({ length: teamCount }, () => [])
    shuffle(pool, rng).forEach((p, i) => teams[i % teamCount].push(p))
    const c = improve(teams)
    const ids = teams.map((t) => t.map((p) => p.id).sort())
    const key = ids.map((t) => t.join()).sort().join('|')
    if (!found.has(key)) found.set(key, { teams: ids, cost: c })
  }

  // Entre as divisões quase tão boas quanto a melhor, escolhe ao acaso,
  // dando preferência às que mudam as duplas do sorteio passado.
  const best = Math.min(...[...found.values()].map((f) => f.cost))
  const good = shuffle([...found.values()].filter((f) => f.cost <= best + 4), rng)
  const fresh = good
    .map((f) => ({ f, s: similarity(f.teams, previous) }))
    .sort((a, b) => a.s - b.s)
    .slice(0, Math.max(1, Math.ceil(good.length / 2)))
  const pick = fresh[Math.floor(rng() * fresh.length)].f

  return {
    teams: shuffle(pick.teams, rng),
    keepers: keepers.map((k) => k.id),
    turn_order: shuffle(players, rng).map((p) => p.id),
  }
}
