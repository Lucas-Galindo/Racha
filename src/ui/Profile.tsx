import { useState, type FormEvent } from 'react'
import { Link, useLocation } from 'wouter'
import { backend, rpc } from '../lib/backend'
import { phoneMask } from '../lib/format'
import { signupError } from '../lib/signup'
import { toast } from './bits'
import { usePhotos } from './photos'
import { DiscPreview, PlayerFields, type PlayerForm } from './PlayerFields'
import { useSession } from './session'

export function Profile() {
  const { me, reload } = useSession()
  const [, go] = useLocation()
  const photoOf = usePhotos([{ player_id: me.id, photo_version: me.photo_version }])
  const saved = photoOf({ player_id: me.id, photo_version: me.photo_version }) ?? null
  const [edit, setEdit] = useState<Partial<PlayerForm>>({})
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const form: PlayerForm = {
    full_name: me.full_name, phone: phoneMask(me.phone), email: me.email ?? '', stars: me.stars, position: me.position, photo: saved, ...edit,
  }

  async function save(e: FormEvent) {
    e.preventDefault()
    const invalid = signupError({ ...form, stars: String(form.stars), username: me.username, password: 'nao-muda-aqui', photo: '' })
    if (invalid) return setError(invalid)
    setBusy(true)
    setError('')
    try {
      await rpc('update_profile', {
        p_full_name: form.full_name, p_stars: form.stars, p_position: form.position, p_phone: form.phone, p_email: form.email,
      })
      if ('photo' in edit) await rpc('set_photo', { p_data: edit.photo ?? null })
      await reload()
      toast('Perfil salvo.')
      go('/')
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
    }
  }

  return (
    <main className="split">
      <header className="board">
        <button type="button" className="back-btn" onClick={() => (history.length > 1 ? history.back() : go('/'))}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.5 4.500 7 12l7.500 7.500M7.500 12H21" /></svg>
          Voltar
        </button>
        <h1 className="big">Seu perfil</h1>
        <p>@{me.username}</p>
        <DiscPreview form={form} set={(p) => setEdit((x) => ({ ...x, ...p }))} />
      </header>
      <form onSubmit={save} className="stack" noValidate>
        <Link href={`/jogador/${me.id}`} className="btn dark">Minhas estatísticas</Link>
        <PlayerFields form={form} set={(p) => setEdit((x) => ({ ...x, ...p }))} />
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn go" disabled={busy}>Salvar perfil</button>
        <button type="button" className="btn line" onClick={async () => { await (await backend()).signOut(); await reload() }}>
          Sair da conta
        </button>
      </form>
    </main>
  )
}
