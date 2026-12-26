import { useEffect, useState } from 'react'
import { Link } from 'wouter'
import { rpc } from '../lib/backend'
import { fieldName, shortName, when } from '../lib/format'
import { explainList } from '../lib/rules'
import type { MatchSummary } from '../lib/types'
import { Disc, oops, Wordmark } from './bits'
import { PinForm } from './EnterPin'
import { usePhotos } from './photos'
import { useSession } from './session'

const over = (m: MatchSummary) => m.finished || new Date(m.starts_at).getTime() + m.duration_min * 60e3 + (m.started ? 3 * 3600e3 : 0) < Date.now()

export function Home() {
  const { me } = useSession()
  const photoOf = usePhotos([{ player_id: me.id, photo_version: me.photo_version }])
  const [list, setList] = useState<MatchSummary[] | null>(null)
  useEffect(() => {
    rpc<MatchSummary[]>('my_matches').then(setList).catch((e) => { oops(e); setList([]) })
  }, [])

  const coming = list?.filter((m) => !over(m)) ?? []
  const past = (list?.filter(over) ?? []).reverse()
  const first = coming.find((m) => !m.cancelled)
  const rest = coming.filter((m) => m !== first)

  return (
    <main className="home">
      <header className="home-top">
        <Wordmark />
        <Link href="/perfil" className="to-me">
          Meu perfil
          <Disc name={me.full_name} photo={photoOf({ player_id: me.id, photo_version: me.photo_version })} tint="red" keeper={me.position === 'goleiro'} />
        </Link>
      </header>
      {first ? <Hero m={first} /> : list && (
        <section className="hero empty">
          <Lines />
          <h1 className="big">Fala, {shortName(me.full_name)}. Nenhum jogo marcado.</h1>
          <p>Digite o PIN que mandaram no grupo ou crie a partida.</p>
        </section>
      )}
      <div className="home-side">
        <PinForm />
        <Link href="/nova" className="btn dark">Criar partida</Link>
      </div>
      {rest.length > 0 && <Rows title="Depois" list={rest} />}
      {past.length > 0 && <Rows title="Já jogadas" list={past} />}
    </main>
  )
}

const Lines = () => (
  <svg className="hero-lines" viewBox="0 0 100 100" preserveAspectRatio="xMaxYMid slice" aria-hidden="true">
    <path d="M72 -10V110M72 50m-26 0a26 26 0 1 0 52 0a26 26 0 1 0 -52 0" />
  </svg>
)

function Hero({ m }: { m: MatchSummary }) {
  const w = when(m.starts_at)
  return (
    <Link href={`/partida/${m.id}`} className="hero">
      <Lines />
      <span className="hero-day"><b>{w.day}</b><span>{w.weekday}<br />{w.month}</span></span>
      <span className="hero-time">{w.time}</span>
      <span className="hero-place">{[m.place, fieldName(m.field_number)].filter(Boolean).join(', ')}</span>
      <span className="hero-foot">
        <span><b>{m.confirmed}</b> na lista. {explainList(m.confirmed, m.playing)}</span>
        <em className={m.joined && !m.started && !m.owes ? 'ok' : ''}>{m.started ? 'Jogo em andamento' : m.owes ? 'Falta pagar' : m.joined ? 'Você está dentro' : 'Falta você confirmar'}</em>
      </span>
    </Link>
  )
}

function Rows({ title, list }: { title: string; list: MatchSummary[] }) {
  return (
    <section className="rows">
      <h2>{title}</h2>
      {list.map((m) => {
        const w = when(m.starts_at)
        return (
          <Link key={m.id} href={`/partida/${m.id}`} className={m.cancelled ? 'off' : ''}>
            <b>{w.day}</b>
            <span><strong>{m.place}</strong><small>{m.cancelled ? 'Cancelada, ' : ''}{w.weekday}, {w.time}{m.is_creator ? ', você organiza' : ''}{m.owes && <b className="owes">Falta pagar</b>}</small></span>
            <i>{m.confirmed}</i>
          </Link>
        )
      })}
    </section>
  )
}
