import { useState } from 'react'
import { Link, useLocation } from 'wouter'
import { rpc } from '../lib/backend'
import { BASE } from '../lib/base'
import { drawTeams } from '../lib/draw'
import { duration, fieldName, phoneMask, when } from '../lib/format'
import { keepersFor } from '../lib/keepers'
import { number } from '../lib/results'
import { explainList, TEAMS } from '../lib/rules'
import { POSITIONS, positionLabel, type Entry } from '../lib/types'
import { inviteText, teamsText } from '../lib/whatsapp'
import { AddPeople } from './AddPeople'
import { copy, Disc, Sheet, Stars } from './bits'
import { FinishSheet } from './FinishSheet'
import { Level } from './Levels'
import { Payments } from './Payments'
import { usePhotos } from './photos'
import { Pitch } from './Pitch'
import { RulesSheet } from './Rules'
import { TopBar } from './TopBar'
import { useMatch } from './useMatch'

type Open = null | 'add' | 'leave' | 'invite' | 'redraw' | 'levels' | 'rules' | 'start' | 'finish' | { entry: string }
const PAIRS: [number, number][] = [[0, 1], [1, 2], [2, 0]]
const FROM = { fixo: 'só joga no gol', time: 'reveza com o time', fora: 'vem de quem está fora' }

export function MatchPage({ id }: { id: string }) {
  const { m, failed, busy, load, act } = useMatch(id)
  const [open, setOpen] = useState<Open>(null)
  const [, go] = useLocation()
  const [pair, setPair] = useState<[number, number]>([0, 1])
  const [swap, setSwap] = useState<{ on: boolean; first: string | null }>({ on: false, first: null })
  const photo = usePhotos(m?.entries ?? [])

  if (!m)
    return (
      <main className="page stop">
        {failed ? <><h1>Não deu para abrir</h1><p>{failed}</p><Link href="/entrar" className="btn dark">Digitar o PIN</Link></> : <p role="status">Abrindo a partida…</p>}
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
  // Sem a migração 0003 não há rodadas, regras, gancho, segundo anfitrião nem cancelamento.
  const full = m.rounds !== undefined
  const running = m.rounds?.find((r) => !r.ended)
  const until = new Date(m.starts_at).getTime() - Date.now()
  // Sem a migração 0004, o jogo ainda abre sozinho 1 hora antes.
  const byButton = m.started_at !== undefined
  const live = byButton ? !!m.started_at : full && (m.rounds!.length > 0 || m.over || (until <= 3600e3 && !!draw))
  const canStart = byButton && !m.started_at && m.is_creator && !!draw && !closed && !m.cancelled
  const lateLeave = full && !m.is_owner && mine?.playing && new Date(m.starts_at).getTime() - 2 * 3600e3 < Date.now()
  const chosen = open && typeof open === 'object' ? byId.get(open.entry) : undefined

  const runDraw = () => act(async () => {
    const d = drawTeams(playing.map((e) => ({ ...e, stars: e.level ?? e.stars ?? 3 })), m.draw?.teams)
    setSwap({ on: false, first: null })
    await rpc('save_draw', { p_match: m.id, p_teams: d.teams, p_keepers: d.keepers, p_order: d.turn_order })
    document.querySelector('.stage')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  })

  const begin = async () => {
    if (await act(() => rpc('start_match', { p_match: m.id, p_start: true }))) go(`/partida/${m.id}/ao-vivo`)
  }
  // Muito antes do horário o toque pode ser engano, então pergunta.
  const askStart = () => (until > 3600e3 ? setOpen('start') : void begin())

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
        <TopBar to="/" label="Voltar ao Menu" />
        <div className="score">
          <h1><b>{w.day}</b><span>{w.weekday}<br />{w.month}</span></h1>
          <p className="score-time">{w.time}</p>
        </div>
        <p className="score-place">{[m.place, fieldName(m.field_number), duration(m.duration_min)].filter(Boolean).join(', ')}</p>
        <p className="score-list" role="status"><b>{playing.length || m.entries.length}</b> {playing.length ? 'jogam.' : 'na lista.'} {explainList(m.entries.length, playing.length)}</p>
        {full && <button className="rules-btn" onClick={() => setOpen('rules')}>Ver as regras do jogo</button>}
        {m.cancelled && (
          <section className="alert">
            <h2>Partida cancelada</h2>
            <p>A lista e o PIN estão fechados. Ninguém leva gancho por este jogo.</p>
            {m.is_creator && !started && <button className="btn dark" disabled={busy} onClick={() => void act(() => rpc('cancel_match', { p_match: m.id, p_cancel: false }), 'A partida voltou.')}>Desfazer cancelamento</button>}
          </section>
        )}
        {live && !m.cancelled && (
          <div className="play">
            {running ? (
              <Link href={`/partida/${m.id}/ao-vivo`} className="play-now">
                <span>Rodada {m.rounds!.length} ao vivo</span>
                <b>{TEAMS[running.a].name} {running.score_a} × {running.score_b} {TEAMS[running.b].name}</b>
              </Link>
            ) : !m.over && <Link href={`/partida/${m.id}/ao-vivo`} className="btn go">Durante o jogo</Link>}
            {(m.over || (!byButton && m.rounds!.length > 0)) && <Link href={`/partida/${m.id}/dados`} className={`btn ${m.over ? 'go' : 'light'}`}>Dados do jogo</Link>}
          </div>
        )}
        {m.suspended && !m.cancelled && <section className="alert"><h2>Você está de gancho</h2><p>Você saiu do jogo anterior em cima da hora e não joga esta partida. Se foi emergência, fale com {m.creator_name}.</p></section>}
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

        {!m.is_creator && <Payments m={m} busy={busy} act={act} />}

        {draw && (
          <section>
            <div className="head"><h2>Times</h2>
              <button className="textlink" onClick={() => void copy(teamsText(m), 'Times copiados. É só colar no grupo.')}>Copiar para o grupo</button></div>
            <div className={`sheets n${draw.teams.length}`}>
              {draw.teams.map((t, i) => (
                <div key={i} className={`team t-${TEAMS[i].key}`}>
                  <h3>{TEAMS[i].name}{m.is_creator && <span>{number(t.reduce((s, x) => s + (byId.get(x)?.level ?? byId.get(x)?.stars ?? 0), 0))} <i aria-label="estrelas">★</i></span>}</h3>
                  <ul>{[...t].sort((a, b) => rank(a) - rank(b)).map((x) => { const e = byId.get(x)!; return <li key={x}>{e.name}<small>{positionLabel(e.position)}</small></li> })}</ul>
                </div>
              ))}
            </div>
            {draw.keepers.length > 0 && <p className="note">No gol o jogo todo: {draw.keepers.map((k) => byId.get(k)?.name).join(' e ')}.</p>}
            {m.is_creator && !m.cancelled && !m.over && (
              <div className="pair">
                <button className="btn line" aria-pressed={swap.on} onClick={() => { setSwap({ on: !swap.on, first: null }); document.querySelector('.stage')?.scrollIntoView({ behavior: 'smooth', block: 'center' }) }}>
                  {swap.on ? 'Cancelar troca' : 'Trocar dois'}
                </button>
                <button className="btn line" disabled={busy} onClick={() => setOpen('redraw')}>Sortear de novo</button>
              </div>
            )}
          </section>
        )}

        {keepers && !m.rounds?.length && !m.over && !m.cancelled && (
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

        {!!m.suspensions?.length && (
          <section>
            <h2>De gancho</h2>
            <ul className="banned">
              {m.suspensions.map((s) => (
                <li key={s.id}><span><strong>{s.name}</strong><small>{s.here ? 'Não joga esta partida' : 'Saiu desta em cima da hora e perde a próxima'}</small></span>
                  <button className="textlink" disabled={busy} onClick={() => void act(() => rpc('forgive', { p_suspension: s.id }), `Gancho perdoado. ${s.name} já pode entrar na lista.`)}>Perdoar</button></li>
              ))}
            </ul>
          </section>
        )}

        {m.is_creator && !m.cancelled && (
          <section>
            <div className="head"><h2>Organizar</h2><Link href={`/partida/${m.id}/editar`} className="textlink">Editar partida</Link></div>
            {byButton && !m.finished_at && !closed && (m.started_at
              ? <button className="btn line danger" onClick={() => setOpen('finish')}>Finalizar partida</button>
              : <><button className="btn go" disabled={busy || !canStart} onClick={askStart}>Começar partida</button>
                <p className="hint">{canStart ? 'Toque quando o jogo começar de verdade, mais cedo ou mais tarde que o marcado.' : 'Sorteie os times para poder começar.'}</p></>)}
            <div className="pin-show"><span>PIN</span><b>{m.pin}</b><small>{closed ? 'Já venceu' : `Vale até ${when(new Date(new Date(m.pin_expires_at).getTime() - 1).toISOString()).date}`}</small></div>
            <div className="pair">
              <button className="btn dark" onClick={() => setOpen('invite')}>Chamar o grupo</button>
              <button className="btn dark" onClick={() => setOpen('add')}>Adicionar jogadores</button>
            </div>
            {canRate && (
              <>
                <button className="btn line" onClick={() => setOpen('levels')}>Ajustar níveis</button>
                <p className="hint">O sorteio usa o nível que você der. Só quem organiza vê.</p>
              </>
            )}
            {m.co_name && <p className="co"><span>Também organiza: <strong>{m.co_name}</strong></span>{m.is_owner && <button className="textlink" disabled={busy} onClick={() => void act(() => rpc('set_co_host', { p_match: m.id, p_player: null }), 'Só você organiza agora.')}>Remover</button>}</p>}
          </section>
        )}
        {m.is_creator && <Payments m={m} busy={busy} act={act} />}
        {!m.is_creator && <p className="hint">Quem organiza: {[m.creator_name, m.co_name].filter(Boolean).join(' e ')}.</p>}
      </div>

      {!m.cancelled && !m.over && <footer className="bar">
        {mine ? (
          <p className="in"><Disc name={mine.name} photo={photo(mine)} tint={myTeam < 0 ? 'plain' : TEAMS[myTeam].key} />
            <span>{mine.playing ? 'Você joga' : `Você é o ${waiting.indexOf(mine) + 1}º da espera`}
              {!started && !m.started_at && !m.rounds?.length && <button className="textlink" onClick={() => setOpen('leave')}>Não vou mais</button>}</span></p>
        ) : !closed && !m.suspended && (
          <button className={`btn ${m.is_creator && playing.length ? 'line' : 'go'}`} disabled={busy} onClick={() => void act(() => rpc('join_match', { p_match: m.id }), 'Presença confirmada.')}>Tô dentro</button>
        )}
        {m.is_creator && playing.length > 0 && !draw && (
          <button className="btn go" disabled={busy} onClick={() => void runDraw()}>Sortear times</button>
        )}
        {canStart && until <= 3 * 3600e3 ? <button className="btn go" disabled={busy} onClick={askStart}>Começar partida</button>
          : draw && m.is_creator && live && !running ? <Link href={`/partida/${m.id}/ao-vivo`} className="btn go">{m.rounds!.length ? 'Próxima rodada' : 'Começar'}</Link>
          : draw && <button className="btn dark" onClick={() => void copy(teamsText(m), 'Times copiados. É só colar no grupo.')}>Copiar times</button>}
        {m.suspended && !mine && <p className="in">Você está de gancho nesta partida</p>}
      </footer>}

      {open === 'add' && <AddPeople matchId={m.id} entries={m.entries} banned={m.suspensions?.filter((s) => s.here).map((s) => s.player_id) ?? []} onClose={() => setOpen(null)} onDone={load} />}
      {open === 'levels' && (
        <Sheet title="Nível de cada um" onClose={() => setOpen(null)}>
          <p className="hint">{full ? 'O nível anda aos poucos com os resultados e os números de cada um. Quando você ajusta, vale o seu, e os próximos jogos seguem dali.' : 'Vale no próximo sorteio e fica de sugestão nas suas próximas partidas.'} Só quem organiza vê.</p>
          <div className="levels">{m.entries.map((e) => <Level key={e.id} matchId={m.id} entry={e} onSaved={load} />)}</div>
          <button className="btn go" onClick={() => setOpen(null)}>Pronto</button>
        </Sheet>
      )}
      {open === 'invite' && (
        <Sheet title="Chamar o grupo" onClose={() => setOpen(null)}>
          <pre className="quote">{inviteText(m, location.origin + BASE)}</pre>
          <button className="btn go" onClick={() => void copy(inviteText(m, location.origin + BASE), 'Convite copiado.')}>Copiar convite</button>
          <a className="btn line" href={`https://wa.me/?text=${encodeURIComponent(inviteText(m, location.origin + BASE))}`} target="_blank" rel="noreferrer">Abrir no WhatsApp</a>
        </Sheet>
      )}
      {open === 'leave' && (
        <Sheet title="Você não vai mais?" onClose={() => setOpen(null)}>
          {lateLeave && <p className="alert"><strong>Faltam menos de 2 horas.</strong> Se sair agora, você leva 1 jogo de gancho e não joga a próxima partida de {m.creator_name}.</p>}
          <p>Sua vaga fica livre na hora. Se voltar depois, você entra no fim da lista.</p>
          <p><strong>Avise também lá no grupo que você não vai mais.</strong></p>
          <button className="btn line" onClick={() => void copy(leaveNote, 'Aviso copiado. Cole no grupo.')}>Copiar aviso para o grupo</button>
          <button className="btn go" disabled={busy} onClick={async () => { if (await act(() => rpc('leave_match', { p_match: m.id, ...(lateLeave && { p_late: true }) }), lateLeave ? 'Você saiu e está de gancho no próximo jogo. Avise no grupo.' : 'Você saiu da lista. Avise no grupo.')) setOpen(null) }}>{lateLeave ? 'Sair e levar o gancho' : 'Sair da lista'}</button>
          <button className="textlink" onClick={() => setOpen(null)}>Continuar no jogo</button>
        </Sheet>
      )}
      {open === 'start' && (
        <Sheet title="Começar agora?" onClose={() => setOpen(null)}>
          <p>O jogo está marcado para {w.weekday}, {w.date}, às {w.time}. Depois de começar, ninguém mais sai da lista sozinho.</p>
          <button className="btn go" disabled={busy} onClick={() => void begin()}>Começar partida</button>
          <button className="textlink" onClick={() => setOpen(null)}>Ainda não</button>
        </Sheet>
      )}
      {open === 'finish' && <FinishSheet m={m} busy={busy} act={act} onClose={() => setOpen(null)} />}
      {open === 'rules' && <RulesSheet m={m} onClose={() => setOpen(null)} />}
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
          {chosen.player_id && full && <Link href={`/jogador/${chosen.player_id}`} className="btn line">Ver estatísticas</Link>}
          {chosen.phone && <p>Telefone: <a href={`tel:+55${chosen.phone}`}>{phoneMask(chosen.phone)}</a></p>}
          {m.is_owner && chosen.player_id && chosen.id !== m.my_entry && !m.cancelled && (m.co_id === chosen.player_id
            ? <button className="btn line" disabled={busy} onClick={async () => { if (await act(() => rpc('set_co_host', { p_match: m.id, p_player: null }), `${chosen.name} não organiza mais.`)) setOpen(null) }}>Remover de anfitrião</button>
            : <div className="promote"><button className="btn dark" disabled={busy} onClick={async () => { if (await act(() => rpc('set_co_host', { p_match: m.id, p_player: chosen.player_id }), `${chosen.name} agora também organiza.`)) setOpen(null) }}>Promover a anfitrião</button>
              <p className="hint">Vai poder fazer tudo nesta partida, inclusive ver telefones e níveis.{m.co_name ? ` Entra no lugar de ${m.co_name}.` : ''}</p></div>)}
          {m.is_creator && !m.cancelled && (
            <button className="btn line danger" disabled={busy} onClick={async () => { if (await act(() => rpc('remove_entry', { p_match: m.id, p_entry: chosen.id }), `${chosen.name} saiu da lista.`)) setOpen(null) }}>Tirar da lista</button>
          )}
        </Sheet>
      )}
    </main>
  )
}
