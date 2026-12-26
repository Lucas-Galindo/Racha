import { useEffect, useState } from 'react'
import { Link } from 'wouter'
import { rpc } from '../lib/backend'
import { fieldName, when } from '../lib/format'
import { number } from '../lib/results'
import { GRADES, positionLabel, type PlayerStats, type StatKey } from '../lib/types'
import { Disc } from './bits'
import { usePhotos } from './photos'
import { useSession } from './session'
import { TopBar } from './TopBar'

type Game = PlayerStats['games'][number]
const mean = (v: (number | null)[]) => {
  const x = v.filter((n): n is number => n !== null)
  return x.length ? x.reduce((a, b) => a + b, 0) / x.length : null
}
const show = (n: number | null) => (n === null ? '–' : number(n))

export function PlayerPage({ id }: { id: string }) {
  const { me } = useSession()
  const [p, setP] = useState<PlayerStats | null>(null)
  const [failed, setFailed] = useState('')
  const who = { player_id: id, photo_version: p?.photo_version ?? 0 }
  const photoOf = usePhotos([who])
  useEffect(() => {
    rpc<PlayerStats>('player_stats', { p_player: id }).then(setP).catch((e) => setFailed(e.message))
  }, [id])

  if (!p)
    return (
      <main className="page stop">
        {failed ? <><h1>Não deu para abrir</h1><p>{failed}</p><Link href="/" className="btn dark">Voltar ao Menu</Link></> : <p role="status">Somando os jogos…</p>}
      </main>
    )

  const sum = (f: (g: Game) => number | null) => p.games.reduce((s, g) => s + (f(g) ?? 0), 0)
  const grade = (k: StatKey) => mean(p.games.map((g) => g[k]))
  const [w, d, l] = [sum((g) => g.wins), sum((g) => g.draws), sum((g) => g.losses)]
  const rounds = w + d + l
  const moved = p.level !== null && p.level_before !== null ? p.level - p.level_before : 0
  const mine = p.id === me.id

  return (
    <main className="data player">
      <header className="board">
        <TopBar label="Voltar" />
        <div className="player-id">
          <Disc name={p.name} photo={photoOf(who)} tint="red" keeper={p.position === 'goleiro'} />
          <div><h1 className="big">{p.name}</h1><p>{positionLabel(p.position)}, @{p.username}</p></div>
        </div>
      </header>
      {p.games.length === 0 ? <p className="hint empty-stats">Os números aparecem aqui depois do primeiro jogo finalizado.</p> : (
        <div className="data-cols">
          <div>
            <section>
              <h2>{mine ? 'Seus números' : 'No total'}</h2>
              <dl className="tiles">
                <div><dt>{p.games.length === 1 ? 'Jogo' : 'Jogos'}</dt><dd>{p.games.length}</dd></div>
                <div><dt>Gols</dt><dd>{sum((g) => g.goals)}</dd></div>
                <div><dt>Assistências</dt><dd>{sum((g) => g.assists)}</dd></div>
                <div><dt>Gols por jogo</dt><dd>{number(sum((g) => g.goals) / p.games.length)}</dd></div>
              </dl>
            </section>
            {rounds > 0 && (
              <section>
                <h2>Rodadas</h2>
                <div className="wdl" aria-hidden="true">{[['w', w], ['d', d], ['l', l]].map(([k, n]) => !!n && <i key={k} className={k as string} style={{ flexGrow: n as number }} />)}</div>
                <p><strong>{w}</strong> {w === 1 ? 'vitória' : 'vitórias'}, <strong>{d}</strong> {d === 1 ? 'empate' : 'empates'} e <strong>{l}</strong> {l === 1 ? 'derrota' : 'derrotas'}. Ganhou {Math.round((100 * w) / rounds)}% das rodadas.</p>
              </section>
            )}
            {p.level !== null && (
              <section>
                <h2>Nível</h2>
                <p className="level-now"><b>{number(p.level)}</b><span aria-label="de 5 estrelas">★</span>
                  {Math.abs(moved) >= 0.05 && <em>{moved > 0 ? 'Subiu' : 'Caiu'} {number(Math.abs(moved))} desde o primeiro jogo</em>}</p>
                <p className="hint">É o nível que o sorteio usa. Só quem organiza vê.</p>
              </section>
            )}
          </div>
          <div>
            <section>
              <h2>Média das notas</h2>
              <ul className="grades">
                {GRADES.map(({ id: k, label }) => { const v = grade(k); return <li key={k}><span>{label}</span><i aria-hidden="true"><u style={{ width: `${(v ?? 0) * 10}%` }} /></i><b>{show(v)}</b></li> })}
              </ul>
            </section>
            <section>
              <h2>Jogo a jogo</h2>
              <table className="table">
                <thead><tr><th scope="col">Jogo</th><th scope="col"><abbr title="Vitórias, empates e derrotas nas rodadas">V-E-D</abbr></th><th scope="col"><abbr title="Gols">Gol</abbr></th><th scope="col"><abbr title="Assistências">Ass</abbr></th><th scope="col"><abbr title="Média das notas">Nota</abbr></th></tr></thead>
                <tbody>{p.games.map((g) => (
                  <tr key={g.id}><th scope="row"><Link href={`/partida/${g.id}/dados`}>{when(g.starts_at).date}<small>{[g.place, fieldName(g.field_number)].filter(Boolean).join(', ')}</small></Link></th>
                    <td>{g.wins}-{g.draws}-{g.losses}</td><td>{show(g.goals)}</td><td>{show(g.assists)}</td><td>{show(mean(GRADES.map((x) => g[x.id])))}</td></tr>
                ))}</tbody>
              </table>
              {!mine && <p className="hint">Entram os jogos que você também pode abrir.</p>}
            </section>
          </div>
        </div>
      )}
    </main>
  )
}
