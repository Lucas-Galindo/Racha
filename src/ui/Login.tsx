import { useState, type FormEvent } from 'react'
import { Link } from 'wouter'
import { backend, DEMO_LOGIN } from '../lib/backend'
import { Disc, Field, Wordmark } from './bits'

export function Login({ demo, onDone }: { demo: boolean; onDone: () => Promise<void> }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function enter(identifier: string, password: string) {
    setBusy(true)
    setError('')
    try {
      await (await backend()).signIn(identifier, password)
      await onDone()
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    void enter(String(f.get('identifier')), String(f.get('password')))
  }

  return (
    <main className="auth">
      <div className="auth-art">
        <svg viewBox="0 0 100 100" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
          <path d="M-10 62H110M50 62m-30 0a30 30 0 1 0 60 0a30 30 0 1 0 -60 0M20 -2V16H80V-2" />
        </svg>
        <span className="d1"><Disc name="C B" tint="red" /></span>
        <span className="d2"><Disc name="D F" tint="blue" /></span>
        <span className="d3"><Disc name="T M" tint="white" keeper /></span>
        <h1><Wordmark /></h1>
        <p>A lista fecha, o sorteio equilibra e o jogo sai.</p>
      </div>
      <form onSubmit={submit} className="auth-form">
        <Field label="Usuário, telefone ou e-mail">
          <input name="identifier" autoComplete="username" autoCapitalize="none" required />
        </Field>
        <Field label="Senha">
          <input name="password" type="password" autoComplete="current-password" required />
        </Field>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn go" disabled={busy}>Entrar</button>
        <Link href="/cadastro" className="btn line">Criar meu cadastro</Link>
        {demo && (
          <button type="button" className="textlink" disabled={busy} onClick={() => void enter(DEMO_LOGIN.identifier, DEMO_LOGIN.password)}>
            Ver com jogadores inventados
          </button>
        )}
      </form>
    </main>
  )
}
