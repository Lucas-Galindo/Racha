import { useState, type FormEvent } from 'react'
import { Link } from 'wouter'
import { backend, rpc } from '../lib/backend'
import { signupError } from '../lib/signup'
import { Field, toast } from './bits'
import { DiscPreview, PlayerFields, type PlayerForm } from './PlayerFields'

export function Signup({ onDone }: { onDone: () => Promise<void> }) {
  const [form, setForm] = useState<PlayerForm>({ full_name: '', phone: '', email: '', stars: 0, position: '', photo: null })
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const set = (p: Partial<PlayerForm>) => setForm((f) => ({ ...f, ...p }))

  async function submit(e: FormEvent) {
    e.preventDefault()
    const { photo, ...rest } = form
    const data = { ...rest, stars: form.stars ? String(form.stars) : '', username, password }
    const invalid = signupError(data)
    if (invalid) return setError(invalid)
    setBusy(true)
    setError('')
    try {
      await (await backend()).signUp(data)
    } catch (err) {
      setError((err as Error).message)
      return setBusy(false)
    }
    // A conta já existe aqui: se só a foto falhar, a pessoa entra e tenta no perfil.
    if (photo) await rpc('set_photo', { p_data: photo }).catch(() => toast('A foto não foi. Tente de novo no perfil.'))
    await onDone()
  }

  return (
    <main className="split">
      <header className="board">
        <Link href="/login" className="back">Voltar</Link>
        <h1 className="big">Entra em campo</h1>
        <DiscPreview form={form} set={set} />
      </header>
      <form onSubmit={submit} className="stack" noValidate>
        <PlayerFields form={form} set={set}>
          <Field label="Nome de usuário" hint="Serve para entrar e para acharem você na lista.">
            <input value={username} onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/\s/g, ''))}
              autoComplete="username" autoCapitalize="none" maxLength={20} required />
          </Field>
        </PlayerFields>
        <Field label="Senha" hint="Pelo menos 8 caracteres.">
          <input value={password} onChange={(e) => setPassword(e.target.value)} type="password" autoComplete="new-password" required />
        </Field>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn go" disabled={busy}>Criar cadastro</button>
      </form>
    </main>
  )
}
