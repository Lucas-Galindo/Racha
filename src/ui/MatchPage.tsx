import { useCallback, useEffect, useState } from 'react'
import { Link } from 'wouter'
import { rpc } from '../lib/backend'
import { drawTeams } from '../lib/draw'
import { duration, fieldName, money, phoneMask, when } from '../lib/format'
import { keepersFor } from '../lib/keepers'
import { explainList, TEAMS } from '../lib/rules'
import { POSITIONS, positionLabel, type Entry, type Match } from '../lib/types'
import { inviteText, teamsText } from '../lib/whatsapp'
import { AddPeople } from './AddPeople'
import { copy, Disc, oops, Sheet, Stars, toast } from './bits'
import { Level } from './Levels'
import { usePhotos } from './photos'
import { Pitch } from './Pitch'
import { TopBar } from './TopBar'

type Open = null | 'add' | 'leave' | 'invite' | 'redraw' | 'levels' | { entry: string }
const PAIRS: [number, number][] = [[0, 1], [1, 2], [2, 0]]
const FROM = { fixo: 'só joga no gol', time: 'reveza com o time', fora: 'vem de quem está fora' }

export function MatchPage({ id }: { id: string }) {
  const [m, setM] = useState<Match | null>(null)
  const [failed, setFailed] = useState('')
  const [open, setOpen] = useState<Open>(null)
  const [busy, setBusy] = useState(false)
  const [pair, setPair] = useState<[number, number]>([0, 1])
  const [swap, setSwap] = useState<{ on: boolean; first: string | null }>({ on: false, first: null })
  const photo = usePhotos(m?.entries ?? [])

  const load = useCallback(async () => {
    const next = await rpc<Match>('get_match', { p_match: id })
    setM(next)
    setFailed('')
  }, [id])

  // Mantém a lista viva enquanto a tela está aberta.
  useEffect(() => {
    load().catch((e) => setFailed(e.message))
    const tick = () => document.visibilityState === 'visible' && load().catch(() => {})
    const t = setInterval(tick, 8000)
    document.addEventListener('visibilitychange', tick)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', tick) }
  }, [load])

  async function act(work: () => Promise<unknown>, done?: string): Promise<boolean> {
    setBusy(true)
    try {
      await work()
      await load()
      if (done) toast(done)
      return true
    } catch (e) {
      oops(e)
      await load().catch(() => {})
      return false
    } finally {
      setBusy(false)
    }
  }

  if (!m)
    return (
      <main className="page stop">
        {failed ? <><h1>Não deu para abrir</h1><p>{failed}</p><Link href="/entrar" className="btn">Digitar o PIN</Link></> : <p role="status">Abrindo a partida…</p>}
      </main>
    )

  const w = when(m.starts_at)
  const playing = m.entries.filter((e) => e.playing)
  const waiting = m.entries.filter((e) => !e.playing)
  const draw = m.draw && !m.draw.stale ? m.draw : null
  const three = draw?.teams.length === 3
  const now: [number, number] = three ? pair : [0, 1]
  const keepers = draw && keepersFor(draw, m.entries, now)
  const rotating = keepers?.filter((k) => k && k.from !== 'fixo').map((k) => k!.id) ?? []
  const byId = new Map(m.entries.map((e) => [e.id, e]))
  const rank = (x: string) => POSITIONS.findIndex((p) => p.id === byId.get(x)?.position)
  const myTeam = draw?.teams.findIndex((t) => t.includes(m.my_entry ?? '')) ?? -1
  const mine = m.my_entry ? byId.get(m.my_entry) : undefined
  // Só o organizador recebe os níveis. Sem a migração 0002 ainda não dá para mudar.
  const canRate = m.is_creator && m.entries.some((e) => e.self_stars !== undefined)
  const started = new Date(m.starts_at) <= new Date()
  const closed = new Date(m.pin_expires_at) <= new Date()
  const chosen = open && typeof open === 'object' ? byId.get(open.entry) : undefined

  const runDraw = () => act(async () => {
    const d = drawTeams(playing.map((e) => ({ ...e, stars: e.stars ?? 3 })), m.draw?.teams)
    setSwap({ on: false, first: null })
    await rpc('save_draw', { p_match: m.id, p_teams: d.teams, p_keepers: d.keepers, p_order: d.turn_order })
    document.querySelector('.stage')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  })

  function pick(e: Entry) {
    if (!swap.on) return setOpen({ entry: e.id })
    if (!swap.first) return setSwap({ on: true, first: e.id })
    if (swap.first === e.id) return setSwap({ on: true, first: null })
    const [a, b] = [swap.first, e.id]
    setSwap({ on: false, first: null })
    void act(() => rpc('swap_players', { p_match: m!.id, p_a: a, p_b: b }), 'Troca feita.')
  }

  const leaveNote = `Pessoal, não vou mais no futebol de ${w.weekday}, ${w.date}, às ${w.time}. Liberei minha vaga na lista.`

  return (
    <main className="match">
      <header className="board">
        <TopBar to="/" label="Voltar" />
        <div className="score">
          <h1><b>{w.day}</b><span>{w.weekday}<br />{w.month}</span></h1>
          <p className="score-time">{w.time}</p>
        </div>
        <p className="score-place">{[m.place, fieldName(m.field_number), duration(m.duration_min)].filter(Boolean).join(', ')}</p>
        <p className="score-list" role="status"><b>{playing.length || m.entries.length}</b> {playing.length ? 'jogam.' : 'na lista.'} {explainList(m.entries.length, playing.length)}</p>
      </header>

      <div className="field-col">
        {three && (
          <div className="chips on-dark" role="group" aria-label="Quem está em campo">
            {PAIRS.map((p) => (
              <button key={p.join()} type="button" aria-pressed={p[0] === pair[0]} onClick={() => setPair(p)}>
                {TEAMS[p[0]].name} × {TEAMS[p[1]].name}
              </button>
            ))}
          </div>
        )}
        {swap.on && <p className="swap-tip" role="status">{swap.first ? `Agora toque em quem troca com ${byId.get(swap.first)?.name}.` : 'Toque no primeiro jogador da troca.'}</p>}
        <Pitch match={m} pair={now} keepers={keepers} photoOf={photo} picked={swap.first} onPick={pick} />
      </div>

      <div className="info">
        {m.is_creator && m.three_teams === 'ask' && (
          <section className="alert">
            <h2>Alguém saiu dos 20</h2>
            <p>Agora são {m.entries.length}. Você escolhe como fica o jogo.</p>
            <div className="pair">
              <button className="btn dark" disabled={busy} onClick={() => void act(() => rpc('choose_three', { p_match: m.id, p_keep: true }))}>Manter 3 times</button>
              <button className="btn line" disabled={busy} onClick={() => void act(() => rpc('choose_three', { p_match: m.id, p_keep: false }))}>Jogar com 14</button>
            </div>
          </section>
        )}
        {m.draw?.stale && playing.length > 0 && <p className="note">A lista mudou depois do sorteio. {m.is_creator ? 'Sorteie de novo para refazer os times.' : 'Espere o novo sorteio.'}</p>}

        {draw && (
          <section>
            <div className="head"><h2>Times</h2>
              <button className="textlink" onClick={() => void copy(teamsText(m), 'Times copiados. É só colar no grupo.')}>Copiar para o grupo</button></div>
            <div className={`sheets n${draw.teams.length}`}>
              {draw.teams.map((t, i) => (
                <div key={i} className={`team t-${TEAMS[i].key}`}>
                  <h3>{TEAMS[i].name}{m.is_creator && <span>{t.reduce((s, x) => s + (byId.get(x)?.stars ?? 0), 0)} <i aria-label="estrelas">★</i></span>}</h3>
                  <ul>{[...t].sort((a, b) => rank(a) - rank(b)).map((x) => { const e = byId.get(x)!; return <li key={x}>{e.name}<small>{positionLabel(e.position)}</small></li> })}</ul>
                </div>
              ))}
            </div>
            {draw.keepers.length > 0 && <p className="note">No gol o jogo todo: {draw.keepers.map((k) => byId.get(k)?.name).join(' e ')}.</p>}
            {m.is_creator && (
              <div className="pair">
                <button className="btn line" aria-pressed={swap.on} onClick={() => { setSwap({ on: !swap.on, first: null }); document.querySelector('.stage')?.scrollIntoView({ behavior: 'smooth', block: 'center' }) }}>
                  {swap.on ? 'Cancelar troca' : 'Trocar dois'}
                </button>
                <button className="btn line" disabled={busy} onClick={() => setOpen('redraw')}>Sortear de novo</button>
              </div>
            )}
          </section>
        )}

        {keepers && (
          <section>
            <h2>No gol agora</h2>
            <ul className="goal">
              {keepers.map((k, side) => k && (
                <li key={side} className={`t-${TEAMS[now[side]].key}`}>
                  <span className="who-goal">{byId.get(k.id)?.name}<small>{FROM[k.from]}</small></span>
                  <em>gol do {TEAMS[now[side]].name}</em>
                </li>
              ))}
            </ul>
            {m.is_creator && rotating.length > 0 && (
              <button className="btn line" disabled={busy} onClick={() => void act(async () => {
                for (const k of rotating) await rpc('add_goal_turn', { p_match: m.id, p_entry: k })
              })}>Chamar os próximos</button>
            )}
          </section>
        )}

        {waiting.length > 0 && (
          <section>
            <h2>Na espera</h2>
            <ol className="wait">
              {waiting.map((e) => (
                <li key={e.id}><button type="button" onClick={() => setOpen({ entry: e.id })}><Disc name={e.name} photo={photo(e)} tint="plain" /><span>{e.name}</span></button></li>
              ))}
            </ol>
            <p className="hint">Entram por ordem de chegada, assim que a conta fechar.</p>
          </section>
        )}

        {m.is_creator && (
          <section>
            <div className="head"><h2>Organizar</h2><Link href={`/partida/${m.id}/editar`} className="textlink">Editar partida</Link></div>
            <div className="pin-show"><span>PIN</span><b>{m.pin}</b><small>{closed ? 'Já venceu' : `Vale até ${when(new Date(new Date(m.pin_expires_at).getTime() - 1).toISOString()).date}`}</small></div>
            <div className="pair">
              <button className="btn dark" onClick={() => setOpen('invite')}>Chamar o grupo</button>
              <button className="btn dark" onClick={() => setOpen('add')}>Adicionar jogadores</button>
            </div>
            {canRate && (
              <>
                <button className="btn line" onClick={() => setOpen('levels')}>Ajustar níveis</button>
                <p className="hint">O sorteio usa o nível que você der. Só você vê.</p>
              </>
            )}
            {!!m.total_cents && <p className="hint">Campo: {money(m.total_cents)}. Só você vê esse valor por enquanto.</p>}
          </section>
        )}
        {!m.is_creator && <p className="hint">Quem organiza: {m.creator_name}.</p>}
      </div>

      <footer className="bar">
        {mine ? (
          <p className="in"><Disc name={mine.name} photo={photo(mine)} tint={myTeam < 0 ? 'plain' : TEAMS[myTeam].key} />
            <span>{mine.playing ? 'Você joga' : `Você é o ${waiting.indexOf(mine) + 1}º da espera`}
              {!started && <button className="textlink" onClick={() => setOpen('leave')}>Não vou mais</button>}</span></p>
        ) : !closed && (
          <button className={`btn ${m.is_creator && playing.length ? 'line' : 'go'}`} disabled={busy} onClick={() => void act(() => rpc('join_match', { p_match: m.id }), 'Presença confirmada.')}>Tô dentro</button>
        )}
        {m.is_creator && playing.length > 0 && !draw && (
          <button className="btn go" disabled={busy} onClick={() => void runDraw()}>Sortear times</button>
        )}
        {draw && <button className="btn dark" onClick={() => void copy(teamsText(m), 'Times copiados. É só colar no grupo.')}>Copiar times</button>}
      </footer>

      {open === 'add' && <AddPeople matchId={m.id} entries={m.entries} onClose={() => setOpen(null)} onDone={load} />}
      {open === 'levels' && (
        <Sheet title="Nível de cada um" onClose={() => setOpen(null)}>
          <p className="hint">Vale no próximo sorteio e fica de sugestão nas suas próximas partidas. Só você vê.</p>
          <div className="levels">{m.entries.map((e) => <Level key={e.id} matchId={m.id} entry={e} onSaved={load} />)}</div>
          <button className="btn go" onClick={() => setOpen(null)}>Pronto</button>
        </Sheet>
      )}
      {open === 'invite' && (
        <Sheet title="Chamar o grupo" onClose={() => setOpen(null)}>
          <pre className="quote">{inviteText(m, location.origin)}</pre>
          <button className="btn go" onClick={() => void copy(inviteText(m, location.origin), 'Convite copiado.')}>Copiar convite</button>
          <a className="btn line" href={`https://wa.me/?text=${encodeURIComponent(inviteText(m, location.origin))}`} target="_blank" rel="noreferrer">Abrir no WhatsApp</a>
        </Sheet>
      )}
      {open === 'leave' && (
        <Sheet title="Você não vai mais?" onClose={() => setOpen(null)}>
          <p>Sua vaga fica livre na hora. Se voltar depois, você entra no fim da lista.</p>
          <p><strong>Avise também lá no grupo que você não vai mais.</strong></p>
          <button className="btn line" onClick={() => void copy(leaveNote, 'Aviso copiado. Cole no grupo.')}>Copiar aviso para o grupo</button>
          <button className="btn go" disabled={busy} onClick={async () => { if (await act(() => rpc('leave_match', { p_match: m.id }), 'Você saiu da lista. Avise no grupo.')) setOpen(null) }}>Sair da lista</button>
          <button className="textlink" onClick={() => setOpen(null)}>Continuar no jogo</button>
        </Sheet>
      )}
      {open === 'redraw' && (
        <Sheet title="Sortear de novo?" onClose={() => setOpen(null)}>
          <p>Os times atuais e as trocas que você fez saem de cena.</p>
          <button className="btn go" disabled={busy} onClick={() => { setOpen(null); void runDraw() }}>Sortear de novo</button>
          <button className="textlink" onClick={() => setOpen(null)}>Manter estes times</button>
        </Sheet>
      )}
      {chosen && (
        <Sheet title={chosen.name} onClose={() => setOpen(null)}>
          <div className="person">
            <Disc name={chosen.name} photo={photo(chosen)} tint="red" keeper={chosen.position === 'goleiro'} />
            <div>{!canRate && chosen.stars !== null && <Stars value={chosen.stars} />}<p>{positionLabel(chosen.position)}</p><p className="hint">{chosen.guest ? 'Convidado, sem cadastro' : `@${chosen.username}`}</p></div>
          </div>
          {canRate && <Level matchId={m.id} entry={chosen} label="Nível" onSaved={load} />}
          {chosen.phone && <p>Telefone: <a href={`tel:+55${chosen.phone}`}>{phoneMask(chosen.phone)}</a></p>}
          {m.is_creator && (
            <button className="btn line danger" disabled={busy} onClick={async () => { if (await act(() => rpc('remove_entry', { p_match: m.id, p_entry: chosen.id }), `${chosen.name} saiu da lista.`)) setOpen(null) }}>Tirar da lista</button>
          )}
        </Sheet>
      )}
    </main>
  )
}
