import { Link, useLocation } from 'wouter'
import { Disc } from './bits'
import { usePhotos } from './photos'
import { useSession } from './session'

const arrow = <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.5 4.500 7 12l7.500 7.500M7.500 12H21" /></svg>

/** Topo das telas internas: voltar de um lado, o próprio perfil do outro. Sem `to`, volta para a tela anterior. */
export function TopBar({ to, label }: { to?: string; label: string }) {
  const { me } = useSession()
  const [, go] = useLocation()
  const who = { player_id: me.id, photo_version: me.photo_version }
  const photoOf = usePhotos([who])
  return (
    <nav className="top-bar">
      {to ? <Link href={to} className="back-btn">{arrow}{label}</Link>
        : <button type="button" className="back-btn" onClick={() => (history.length > 1 ? history.back() : go('/'))}>{arrow}{label}</button>}
      <Link href="/perfil" className="to-me">
        Meu perfil
        <Disc name={me.full_name} photo={photoOf(who)} tint="red" keeper={me.position === 'goleiro'} />
      </Link>
    </nav>
  )
}
