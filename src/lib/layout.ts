import type { Keeper } from './keepers'
import type { Draw, Entry, Position } from './types'

/** Posição no palco: x e y em centésimos da largura do campo. */
export interface Spot { x: number; y: number; side?: 0 | 1; keeper?: boolean; bench?: boolean }

export const PITCH = 142
/** O campo e a sobra para caber o nome do goleiro de baixo. */
export const STAGE = PITCH + 5
const KEEPER_Y = 8.5
const ROWS_Y = [25, 41, 57.5]

/** Linhas de jogadores do gol até o meio, para cada quantidade em campo. */
const SHAPES: Record<number, number[][]> = {
  0: [], 1: [[], [50]], 2: [[], [30, 70]], 3: [[50], [28, 72]], 4: [[30, 70], [30, 70]],
  5: [[28, 72], [50], [28, 72]], 6: [[30, 70], [17, 83], [36, 64]], 7: [[22, 50, 78], [32, 68], [32, 68]],
}
const RANK: Record<Position, number> = { goleiro: 0, defesa: 1, meio: 2, livre: 3, ataque: 4 }

function half(count: number, side: 0 | 1): Spot[] {
  return (SHAPES[Math.min(count, 7)] ?? []).flatMap((xs, row) =>
    xs.map((x) => (side ? { x: 100 - x, y: PITCH - ROWS_Y[row], side } : { x, y: ROWS_Y[row], side })))
}
const goal = (side: 0 | 1): Spot => ({ x: 50, y: side ? PITCH - KEEPER_Y : KEEPER_Y, side, keeper: true })

/** Vagas antes do sorteio: vão enchendo na ordem de chegada. */
export function slots(size: number): Spot[] {
  if (size > 14)
    return Array.from({ length: 20 }, (_, i) => ({ x: 14 + (i % 4) * 24, y: 15 + Math.floor(i / 4) * 27.5 }))
  const line = size / 2 - 1
  const sides = [[goal(0), ...half(line, 0)], [goal(1), ...half(line, 1)]]
  // Alterna os lados, para os dois encherem juntos.
  return sides[0].flatMap((s, i) => [s, sides[1][i]]).map(({ x, y }) => ({ x, y }))
}

export function drawnSpots(draw: Draw, entries: Entry[], pair: [number, number], keepers: [Keeper | null, Keeper | null]) {
  const byId = new Map(entries.map((e) => [e.id, e]))
  const spots = new Map<string, Spot>()
  pair.forEach((t, i) => {
    const side = i as 0 | 1
    const k = keepers[side]
    if (k) spots.set(k.id, goal(side))
    const line = draw.teams[t]
      .filter((id) => id !== k?.id)
      .sort((a, b) => RANK[byId.get(a)!.position] - RANK[byId.get(b)!.position])
    half(line.length, side).forEach((s, j) => spots.set(line[j], s))
  })
  const off = [...draw.teams.flat(), ...draw.keepers].filter((id) => !spots.has(id))
  const perRow = off.length > 5 ? Math.ceil(off.length / 2) : off.length
  off.forEach((id, i) => {
    const row = Math.floor(i / perRow)
    const inRow = Math.min(perRow, off.length - row * perRow)
    spots.set(id, { x: 50 + ((i % perRow) - (inRow - 1) / 2) * 21, y: PITCH + 15 + row * 20, bench: true })
  })
  const height = off.length ? PITCH + 6 + Math.ceil(off.length / perRow) * 20 : STAGE
  return { spots, height }
}
