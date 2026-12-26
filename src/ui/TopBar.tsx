import { Link } from 'wouter'
import { Disc } from './bits'
import { usePhotos } from './photos'
import { useSession } from './session'

/** Topo das telas internas: voltar de um lado, o próprio perfil do outro. */
export function TopBar({ to, label }: { to: string; label: string }) {
  const { me } = useSession()
  const who = { player_id: me.id, photo_version: me.photo_version }
  const photoOf = usePhotos([who])
  return (
    <nav className="top-bar">
      <Link href={to} className="back-btn">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.5 4.500 7 12l7.500 7.500M7.500 12H21" /></svg>
        {label}
      </Link>
      <Link href="/perfil" className="to-me">
        Meu perfil
        <Disc name={me.full_name} photo={photoOf(who)} tint="red" keeper={me.position === 'goleiro'} />
      </Link>
    </nav>
  )
}
