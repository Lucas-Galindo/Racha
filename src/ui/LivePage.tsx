import { useEffect, useRef, useState, type MutableRefObject } from 'react'
import { Link } from 'wouter'
import { rpc } from '../lib/backend'
import { keepersFor } from '../lib/keepers'
import { clock, doneRounds, elapsed } from '../lib/results'
import { TEAMS } from '../lib/rules'
import type { Round } from '../lib/types'
import { Sheet } from './bits'
import { FinishSheet } from './FinishSheet'
import { RulesSheet } from './Rules'
import { StatsForm } from './StatsForm'
import { TopBar } from './TopBar'
import { useMatch } from './useMatch'

const PAIRS: [number, number][] = [[0, 1], [0, 2], [1, 2]]

let audio: AudioContext | null = null
/** O navegador só deixa tocar som depois de um toque na tela. */
const unlock = () => { audio ??= new AudioContext(); void audio.resume() }
function whistle() {
  navigator.vibrate?.([400, 150, 400, 150, 800])
  if (!audio) return
  for (const [at, len] of [[0, 0.25], [0.35, 0.25], [0.7, 0.8]]) {
    const [o, g] = [audio.createOscillator(), audio.createGain()]
    o.type = 'square'
    o.frequency.value = 2300
    g.gain.value = 0.12
    o.connect(g).connect(audio.destination)
    o.start(audio.currentTime + at)
    o.stop(audio.currentTime + at + len)
  }
}

function Clock({ r, limit, skew }: { r: Round; limit: number; skew: MutableRefObject<number> }) {
  const [, tick] = useState(0)
  const rang = useRef(elapsed(r, skew.current) >= limit)
  useEffect(() => {
    const t = setInterval(() => {
      tick((n) => n + 1)
      const up = elapsed(r, skew.current) >= limit
      if (up && !rang.current) whistle()
      rang.current = up
    }, 250)
    return () => clearInterval(t)
  }, [r, limit, skew])
  const left = limit - elapsed(r, skew.current)
  return (
    <p className={`clock-big${left <= 0 ? ' up' : ''}`} role="timer">
      {left > 0 ? clock(Math.ceil(left / 1000) * 1000) : 'Tempo!'}
      <small>{left <= 0 ? `passou ${clock(-left)}` : r.running_since ? 'para acabar' : 'pausado'}</small>
    </p>
  )
}

/** Não deixa a tela apagar durante o jogo. */
function useAwake() {
  useEffect(() => {
    let lock: WakeLockSentinel | undefined
    const get = () => document.visibilityState === 'visible' && navigator.wakeLock?.request('screen').then((l) => { lock = l }).catch(() => {})
    void get()
    document.addEventListener('visibilitychange', get)
    document.addEventListener('pointerdown', unlock)
    return () => {
      document.removeEventListener('visibilitychange', get)
      document.removeEventListener('pointerdown', unlock)
      void lock?.release()
    }
  }, [])
}

export function RoundLine({ r, n, children }: { r: Round; n: number; children?: React.ReactNode }) {
  const winner = r.score_a === r.score_b ? null : r.score_a > r.score_b ? r.a : r.b
  return (
    <li className="round">
      <span className="round-n">{n}</span>
      <span className="round-score">
        <i className={`dot t-${TEAMS[r.a].key}`} /><span className={winner === r.a ? 'won' : ''}>{TEAMS[r.a].name}</span>
        <b>{r.score_a}<i className="times">×</i>{r.score_b}</b>
        <span className={winner === r.b ? 'won' : ''}>{TEAMS[r.b].name}</span><i className={`dot t-${TEAMS[r.b].key}`} />
      </span>
      {children}
    </li>
  )
}

export function LivePage({ id }: { id: string }) {
  const { m, failed, busy, act, load, skew } = useMatch(id, true)
  const [sheet, setSheet] = useState<null | 'mine' | 'rules' | 'finish'>(null)
  useAwake()
  const home = `/partida/${id}`

  if (!m || !m.rounds)
    return (
      <main className="page stop">
        {failed || m ? <><h1>Ainda não dá para abrir</h1><p>{failed || 'O placar ao vivo está sendo preparado.'}</p><Link href={home} className="btn dark">Voltar à partida</Link></> : <p role="status">Abrindo o placar…</p>}
      </main>
    )

  const open = m.rounds.find((r) => !r.ended)
  const done = doneRounds(m)
  // Sem a migração 0004, o jogo ainda abre sozinho 1 hora antes.
  const waiting = m.started_at === null
  const last = done.at(-1)
  const boss = m.is_creator
  const draw = m.draw && !m.draw.stale ? m.draw : null
  const name = (x: string) => m.entries.find((e) => e.id === x)?.name
  const mine = m.entries.find((e) => e.id === m.my_entry && e.playing)
  const limit = (m.round_min ?? 7) * 60e3
  const pairs = draw?.teams.length === 3 ? PAIRS : PAIRS.slice(0, 1)
  const out = open && draw?.teams.length === 3 ? 3 - open.a - open.b : null

  const start = ([a, b]: [number, number]) => act(() => {
    const k = keepersFor(draw!, m.entries, [a, b])
    return rpc('start_round', {
      p_match: id, p_a: a, p_b: b,
      p_keepers: k.flatMap((x) => (x ? [x.id] : [])), p_turns: k.flatMap((x) => (x && x.from !== 'fixo' ? [x.id] : [])),
    })
  })
  const goal = (r: Round, a: number, b: number) => act(() => rpc('add_goal', { p_match: id, p_round: r.id, p_a: a, p_b: b }))
  const time = (p_action: string) => act(() => rpc('round_clock', { p_match: id, p_action }))

  const half = (r: Round, side: 0 | 1) => {
    const team = side ? r.b : r.a
    const score = side ? r.score_b : r.score_a
    return (
      <section className={`half t-${TEAMS[team].key}`} aria-label={`Time ${TEAMS[team].name}`}>
        <h2>{TEAMS[team].name}</h2>
        <output className="digits" key={score}>{score}</output>
        {r.keepers[side] && <p className="half-keeper">No gol: {name(r.keepers[side])}</p>}
        {boss && !r.ended && (
          <>
            <button className="goal-btn" disabled={busy} onClick={() => void goal(r, side ? 0 : 1, side ? 1 : 0)}>Gol</button>
            <button className="textlink" disabled={busy || !score} onClick={() => void goal(r, side ? 0 : -1, side ? -1 : 0)}>Tirar 1</button>
          </>
        )}
      </section>
    )
  }

  return (
    <main className="live">
      <header className="live-top">
        <TopBar to={home} label="Voltar" />
        <h1>{open ? `Rodada ${m.rounds.length}` : m.finished_at ? 'Partida finalizada' : done.length ? `Fim da rodada ${done.length}` : 'Durante o jogo'}</h1>
        {open && <Clock key={open.id + open.ended} r={open} limit={limit} skew={skew} />}
      </header>

      {(open ?? last) && <div className="duel">{half((open ?? last)!, 0)}{half((open ?? last)!, 1)}</div>}

      <div className="live-body">
        {out !== null && <p className="note">Fora agora: {TEAMS[out].name}.</p>}
        {open && boss && (
          <div className="pair">
            <button className="btn line" disabled={busy} onClick={() => void time(open.running_since ? 'pause' : 'resume')}>{open.running_since ? 'Pausar' : 'Continuar'}</button>
            <button className="btn go" disabled={busy} onClick={() => void time('end')}>Encerrar rodada</button>
          </div>
        )}
        {waiting && !m.finished_at && boss && draw && (
          <section>
            <button className="btn go" disabled={busy} onClick={() => { unlock(); void act(() => rpc('start_match', { p_match: id, p_start: true })) }}>Começar partida</button>
            <p className="hint">Depois você escolhe os times da primeira rodada.</p>
          </section>
        )}
        {!open && !m.finished_at && boss && !(waiting && draw) && (draw ? (
          <section className="next">
            <h2>{pairs.length === 1 ? `Abrir a rodada ${done.length + 1}` : done.length ? "Quem joga agora?" : "Quem começa?"}</h2>
            {pairs.map((p) => (
              <button key={p.join()} className="next-btn" disabled={busy} onClick={() => { unlock(); void start(p) }}>
                <span className={`t-${TEAMS[p[0]].key}`}>{TEAMS[p[0]].name}</span><i className="times">×</i><span className={`t-${TEAMS[p[1]].key}`}>{TEAMS[p[1]].name}</span>
              </button>
            ))}
            <p className="hint">O relógio de {m.round_min} minutos começa assim que você toca. A rodada também acaba com {m.goal_limit} {m.goal_limit === 1 ? 'gol' : 'gols'}.</p>
            {last && <button className="textlink" disabled={busy} onClick={() => void time('reopen')}>Foi engano, reabrir a rodada {done.length}</button>}
          </section>
        ) : <p className="note">{m.draw?.stale ? 'A lista mudou. Sorteie os times de novo para começar outra rodada.' : 'Sorteie os times para começar.'} <Link href={home}>Ir para a partida</Link></p>)}
        {!open && !m.finished_at && !boss && <p className="note">{waiting ? 'A partida ainda não começou.' : 'Esperando quem organiza abrir a próxima rodada.'}</p>}

        {done.length > 0 && (
          <section>
            <h2>Rodadas</h2>
            <ol className="rounds">{[...done].reverse().map((r) => <RoundLine key={r.id} r={r} n={m.rounds!.indexOf(r) + 1} />)}</ol>
          </section>
        )}
        <div className="live-links">
          {mine && m.rounds.length > 0 && <button className="btn dark" onClick={() => setSheet('mine')}>Meus gols e assistências</button>}
          {(m.finished_at || m.over) && <Link href={`${home}/dados`} className="btn dark">Ver dados do jogo</Link>}
          <button className="btn line" onClick={() => setSheet('rules')}>Regras do jogo</button>
          {boss && !m.over && done.length > 0 && <Link href={`${home}/dados`} className="btn line">Corrigir placares</Link>}
          {boss && !m.finished_at && (m.started_at || m.rounds.length > 0) && <button className="btn line danger" onClick={() => setSheet('finish')}>Finalizar partida</button>}
          {boss && m.started_at && !m.finished_at && !m.rounds.length && <button className="textlink" disabled={busy} onClick={() => void act(() => rpc('start_match', { p_match: id, p_start: false }), 'Início desfeito.')}>Foi engano, a partida ainda não começou</button>}
        </div>
      </div>

      {sheet === 'rules' && <RulesSheet m={m} onClose={() => setSheet(null)} />}
      {sheet === 'mine' && mine && <Sheet title="Meus números" onClose={() => setSheet(null)}><StatsForm m={m} entry={mine} onSaved={async () => { await load(); setSheet(null) }} /></Sheet>}
      {sheet === 'finish' && <FinishSheet m={m} busy={busy} act={act} onClose={() => setSheet(null)} />}
    </main>
  )
}
