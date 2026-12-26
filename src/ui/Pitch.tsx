import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { labels } from '../lib/format'
import type { Keeper } from '../lib/keepers'
import { drawnSpots, PITCH, slots, STAGE, type Spot } from '../lib/layout'
import { nextSize, TEAMS } from '../lib/rules'
import type { Entry, Match } from '../lib/types'
import { Disc, type Tint } from './bits'

type Phase = 'still' | 'gather' | 'deal'

const at = (s: { x: number; y: number }): CSSProperties =>
  ({ '--x': `${s.x}cqw`, '--y': `${s.y}cqw` }) as CSSProperties

export function Pitch({ match, pair, keepers, photoOf, picked, onPick }: {
  match: Match
  pair: [number, number]
  keepers: [Keeper | null, Keeper | null] | null
  photoOf: (e: Entry) => string | undefined
  picked: string | null
  onPick: (e: Entry) => void
}) {
  const draw = match.draw && !match.draw.stale ? match.draw : null
  const { entries } = match
  const name = useMemo(() => labels(entries), [entries])

  // Campo antes do sorteio.
  const confirmed = entries.length
  const playing = entries.filter((e) => e.playing).length
  const size = playing > 14 ? 20 : (nextSize(confirmed) ?? 20)
  const open = slots(size)
  const before = new Map<string, Spot>(entries.slice(0, size).map((e, i) => [e.id, open[i]]))

  const after = draw && keepers ? drawnSpots(draw, entries, pair, keepers) : null
  const teamOf = new Map(draw?.teams.flatMap((t, i) => t.map((id) => [id, i] as const)))

  // Sorteio novo: os discos se juntam no meio, giram e saem um a um para os times.
  const [phase, setPhase] = useState<Phase>('still')
  const [turn, setTurn] = useState(0)
  const [dealt, setDealt] = useState(0)
  const seen = useRef(draw?.id)
  useEffect(() => {
    if (!draw || seen.current === draw.id) return void (seen.current = draw?.id)
    seen.current = draw.id
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const total = draw.turn_order.length
    const timers = [0, 1, 2, 3].map((n) => setTimeout(() => { setPhase('gather'); setTurn(n) }, n * 380))
    for (let i = 0; i <= total; i++)
      timers.push(setTimeout(() => { setPhase('deal'); setDealt(i) }, 1650 + i * 130))
    timers.push(setTimeout(() => setPhase('still'), 1650 + total * 130 + 500))
    return () => { timers.forEach(clearTimeout); setPhase('still') }
  }, [draw?.id])

  const order = new Map(draw?.turn_order.map((id, i) => [id, i]))
  const swirl = (i: number): Spot => {
    const r = 5 * Math.sqrt(((i * 7 + turn * 5) % 20) + 0.5)
    const a = i * 2.399 + turn * 1.9
    return { x: 50 + r * Math.cos(a), y: PITCH / 2 + r * Math.sin(a) }
  }
  const inPile = (id: string) => phase === 'gather' || (phase === 'deal' && (order.get(id) ?? 0) >= dealt)

  const shown = entries.filter((e) => (after ? after.spots.has(e.id) : before.has(e.id)))
  const height = after ? after.height : STAGE

  return (
    <div className={`stage ${phase}`} style={{ aspectRatio: `100 / ${height}` }}>
      <svg className="lines" viewBox={`0 0 100 ${PITCH}`} aria-hidden="true">
        <path d="M3 3H97V139H3zM3 71H97M50 71m-13 0a13 13 0 1 0 26 0a13 13 0 1 0 -26 0M24 3V20H76V3M24 139V122H76V139M38 3V9H62V3M38 139V133H62V139M41 20a11 11 0 0 0 18 0M41 122a11 11 0 0 1 18 0M3 6a3 3 0 0 0 3 -3M94 3a3 3 0 0 0 3 3M3 136a3 3 0 0 1 3 3M97 136a3 3 0 0 0 -3 3" />
      </svg>
      {!after && open.slice(entries.length).map((s, i) => <span key={i} className="slot" style={at(s)} />)}
      {after && height > STAGE && phase === 'still' && <span className="off-label">De fora</span>}
      {shown.map((e, i) => {
        const pile = !!draw && inPile(e.id)
        const spot = pile ? swirl(order.get(e.id) ?? i) : (after?.spots.get(e.id) ?? before.get(e.id)!)
        const team = teamOf.get(e.id)
        const tint: Tint = pile ? 'plain' : after ? (team === undefined ? 'plain' : TEAMS[team].key) : e.playing ? 'plain' : 'wait'
        return (
          <button
            key={e.id} type="button" style={at(spot)}
            className={`man${spot.bench ? ' bench' : ''}${picked === e.id ? ' picked' : ''}${match.my_entry === e.id ? ' mine' : ''}`}
            onClick={() => onPick(e)}
            aria-label={`${e.name}${team === undefined ? '' : `, time ${TEAMS[team].name}`}${e.playing ? '' : ', na espera'}`}
          >
            <Disc name={e.name} photo={photoOf(e)} tint={tint} keeper={!pile && (after ? !!spot.keeper : e.position === 'goleiro')} />
            <span className="man-name">{name.get(e.id)}</span>
          </button>
        )
      })}
    </div>
  )
}
