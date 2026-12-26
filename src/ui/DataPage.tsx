import { useState } from 'react'
import { Link } from 'wouter'
import { rpc } from '../lib/backend'
import { fieldName, when } from '../lib/format'
import { balance, bests, clock, doneRounds, lineup, standings } from '../lib/results'
import { TEAMS } from '../lib/rules'
import type { StatKey } from '../lib/types'
import { Disc, Sheet } from './bits'
import { RoundLine } from './LivePage'
import { usePhotos } from './photos'
import { Receipt } from './Receipt'
import { StatsForm, Stepper } from './StatsForm'
import { TopBar } from './TopBar'
import { useMatch } from './useMatch'

const COLS: { id: StatKey; short: string; label: string }[] = [
  { id: 'goals', short: 'Gol', label: 'Gols' }, { id: 'assists', short: 'Ass', label: 'Assistências' },
  { id: 'dribbles', short: 'Dri', label: 'Dribles' }, { id: 'passes', short: 'Pas', label: 'Passes' },
  { id: 'intercepts', short: 'Int', label: 'Interceptações' }, { id: 'steals', short: 'Rou', label: 'Roubadas de bola' },
]
const PAIRS = [[0, 1], [0, 2], [1, 2]]

export function DataPage({ id }: { id: string }) {
  const { m, failed, busy, act, load } = useMatch(id)
  const [sheet, setSheet] = useState<null | 'add' | { round: string } | { entry: string }>(null)
  const [fresh, setFresh] = useState({ pair: 0, a: 0, b: 0 })
  const photo = usePhotos(m?.entries ?? [])
  const home = `/partida/${id}`

  if (!m || !m.rounds)
    return (
      <main className="page stop">
        {failed || m ? <><h1>Ainda não dá para abrir</h1><p>{failed || 'Os dados do jogo estão sendo preparados.'}</p><Link href={home} className="btn dark">Voltar à partida</Link></> : <p role="status">Abrindo os dados…</p>}
      </main>
    )

  const w = when(m.starts_at)
  const done = doneRounds(m)
  const table = standings(m)
  const best = bests(m)
  const boss = m.is_creator
  const played = m.entries.filter((e) => e.playing)
  const mine = played.find((e) => e.id === m.my_entry)
  const late = new Date(m.pin_expires_at) <= new Date()
  const round = sheet && typeof sheet === 'object' && 'round' in sheet ? m.rounds.find((r) => r.id === sheet.round) : undefined
  const person = sheet && typeof sheet === 'object' && 'entry' in sheet ? played.find((e) => e.id === sheet.entry) : undefined
  const scored = done.reduce((s, r) => s + r.score_a + r.score_b, 0)
  const claimed = played.reduce((s, e) => s + (m.stats?.[e.id]?.goals ?? 0), 0)
  const missing = played.filter((e) => m.stats?.[e.id]?.dribbles == null).length
  const pairs = m.draw?.teams.length === 3 ? PAIRS : PAIRS.slice(0, 1)
  const teamOf = (x: string) => (done.length ? lineup(m, done.at(-1)!) : m.draw?.teams ?? []).findIndex((t) => t.includes(x))

  return (
    <main className="data">
      <header className="board">
        <TopBar to={home} label="Voltar" />
        <h1 className="big">Dados do jogo</h1>
        <p>{[`${w.weekday}, ${w.date}, ${w.time}`, m.place, fieldName(m.field_number)].filter(Boolean).join(', ')}</p>
      </header>
      <div className="data-cols">
        <div>
          <section>
            <div className="head"><h2>Placar das rodadas</h2>{!m.finished_at && !late && <Link href={`${home}/ao-vivo`} className="textlink">Ao vivo</Link>}</div>
            {done.length ? (
              <ol className="rounds">
                {done.map((r) => (
                  <RoundLine key={r.id} r={r} n={m.rounds!.indexOf(r) + 1}>
                    {boss ? <button className="textlink" onClick={() => setSheet({ round: r.id })} aria-label={`Corrigir a rodada ${m.rounds!.indexOf(r) + 1}`}>Corrigir</button>
                      : r.elapsed_ms > 0 && <small>{clock(r.elapsed_ms)}</small>}
                  </RoundLine>
                ))}
              </ol>
            ) : <p className="hint">Nenhuma rodada registrada ainda.</p>}
            {boss && (m.draw ? <button className="btn line" onClick={() => { setFresh({ pair: 0, a: 0, b: 0 }); setSheet('add') }}>Lançar uma rodada</button>
              : <p className="hint">Sorteie os times para lançar os placares.</p>)}
          </section>

          {done.length > 0 && (
            <section>
              <h2>Saldo de gols</h2>
              <table className="table">
                <thead><tr><th scope="col">Time</th><th scope="col"><abbr title="Vitórias">V</abbr></th><th scope="col"><abbr title="Empates">E</abbr></th><th scope="col"><abbr title="Derrotas">D</abbr></th><th scope="col">Gols</th><th scope="col">Saldo</th></tr></thead>
                <tbody>{table.map((r) => (
                  <tr key={r.team}><th scope="row"><i className={`dot t-${TEAMS[r.team].key}`} />{TEAMS[r.team].name}</th><td>{r.wins}</td><td>{r.draws}</td><td>{r.losses}</td><td>{r.for}</td><td><b>{balance(r)}</b></td></tr>
                ))}</tbody>
              </table>
            </section>
          )}

          {best.length > 0 && (
            <section>
              <h2>Melhores da partida</h2>
              <ul className="bests">
                {best.map((b) => (
                  <li key={b.id}><span>{b.label}</span><strong>{b.who.length > 3 ? `${b.who.length} jogadores empatados` : b.who.map((e) => e.name).join(', ')}</strong><b>{b.value}</b></li>
                ))}
              </ul>
            </section>
          )}
        </div>
        <div>
          {mine && (
            <section className="my-stats">
              <h2>Seus números</h2>
              {late && !boss ? <p className="hint">O prazo para preencher terminou no dia seguinte ao jogo.</p> : <StatsForm m={m} entry={mine} onSaved={load} />}
            </section>
          )}
          <section>
            <h2>Todos os jogadores</h2>
            <p className="hint">{boss ? 'Toque em um jogador para corrigir ou ver todos os jogos dele. A sua correção vale mais que o número dele.' : 'Toque em um jogador para ver todos os jogos dele.'}</p>
            {boss && done.length > 0 && claimed !== scored && <p className="note">Os jogadores somam {claimed} {claimed === 1 ? 'gol' : 'gols'}, e o placar tem {scored}. Confira quem falta ou exagerou.</p>}
            {m.over && missing > 0 && <p className="hint">{missing === 1 ? 'Falta 1 jogador' : `Faltam ${missing} jogadores`} dar as notas.</p>}
            <table className="table people">
              <thead><tr><th scope="col">Jogador</th>{COLS.map((c) => <th key={c.id} scope="col"><abbr title={c.label}>{c.short}</abbr></th>)}</tr></thead>
              <tbody>
                {[...played].sort((a, b) => (m.stats?.[b.id]?.goals ?? -1) - (m.stats?.[a.id]?.goals ?? -1) || a.name.localeCompare(b.name)).map((e) => {
                  const s = m.stats?.[e.id]
                  const t = teamOf(e.id)
                  const label = <><Disc name={e.name} photo={photo(e)} tint={t < 0 ? 'plain' : TEAMS[t].key} /><span>{e.name}</span></>
                  return (
                    <tr key={e.id} className={e.id === m.my_entry ? 'me-row' : ''}>
                      <th scope="row">{boss && e.id !== m.my_entry ? <button onClick={() => setSheet({ entry: e.id })}>{label}</button> : e.player_id ? <Link href={`/jogador/${e.player_id}`} className="cell">{label}</Link> : <span className="cell">{label}</span>}</th>
                      {COLS.map((c) => <td key={c.id} className={s?.fixed.includes(c.id) ? 'fixed' : ''}>{s?.[c.id] ?? '–'}</td>)}
                    </tr>
                  )
                })}
              </tbody>
            </table>
            {played.some((e) => m.stats?.[e.id]?.fixed.length) && <p className="hint">Sublinhado: corrigido por quem organiza.</p>}
          </section>
        </div>
      </div>
      <Receipt m={m} />
      {boss && m.finished_at && !late && <button className="textlink reopen" disabled={busy} onClick={() => void act(() => rpc('finish_match', { p_match: id, p_done: false }), 'Partida reaberta.')}>Foi engano, reabrir a partida</button>}

      {round && (
        <Sheet title={`Rodada ${m.rounds.indexOf(round) + 1}`} onClose={() => setSheet(null)}>
          {[0, 1].map((side) => (
            <div className="stat-line" key={side}>
              <strong>{TEAMS[side ? round.b : round.a].name}</strong>
              <Stepper label={`gols do ${TEAMS[side ? round.b : round.a].name}`} value={side ? round.score_b : round.score_a} disabled={busy}
                onChange={(n) => void act(() => rpc('add_goal', { p_match: id, p_round: round.id, p_a: side ? 0 : n - round.score_a, p_b: side ? n - round.score_b : 0 }))} />
            </div>
          ))}
          <button className="btn go" onClick={() => setSheet(null)}>Pronto</button>
          <button className="textlink danger-text" disabled={busy} onClick={async () => { if (await act(() => rpc('delete_round', { p_match: id, p_round: round.id }), 'Rodada apagada.')) setSheet(null) }}>Apagar esta rodada</button>
        </Sheet>
      )}
      {sheet === 'add' && (
        <Sheet title="Lançar uma rodada" onClose={() => setSheet(null)}>
          {pairs.length > 1 && (
            <div className="chips" role="group" aria-label="Quem jogou">
              {pairs.map((p, i) => <button key={i} type="button" aria-pressed={fresh.pair === i} onClick={() => setFresh({ ...fresh, pair: i })}>{TEAMS[p[0]].name} × {TEAMS[p[1]].name}</button>)}
            </div>
          )}
          {(['a', 'b'] as const).map((k, side) => {
            const t = TEAMS[pairs[fresh.pair][side]].name
            return <div className="stat-line" key={k}><strong>{t}</strong><Stepper label={`gols do ${t}`} value={fresh[k]} onChange={(n) => setFresh({ ...fresh, [k]: n })} /></div>
          })}
          <button className="btn go" disabled={busy} onClick={async () => {
            const [p_a, p_b] = pairs[fresh.pair]
            if (await act(() => rpc('add_round', { p_match: id, p_a, p_b, p_score_a: fresh.a, p_score_b: fresh.b }), 'Rodada lançada.')) setSheet(null)
          }}>Lançar</button>
        </Sheet>
      )}
      {person && (
        <Sheet title={person.name} onClose={() => setSheet(null)}>
          {person.player_id && <Link href={`/jogador/${person.player_id}`} className="textlink">Ver todos os jogos de {person.name}</Link>}
          <StatsForm m={m} entry={person} onSaved={async () => { await load(); setSheet(null) }} />
        </Sheet>
      )}
    </main>
  )
}
