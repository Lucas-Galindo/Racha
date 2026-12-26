import { useEffect, useState } from 'react'
import { useLocation } from 'wouter'
import { rpc } from '../lib/backend'
import { TopBar } from './TopBar'

export function PinForm({ initial = '' }: { initial?: string }) {
  const [pin, setPin] = useState(initial)
  const [error, setError] = useState('')
  const [, go] = useLocation()

  async function enter(value: string) {
    setError('')
    try {
      const r = await rpc<{ blocked: boolean; match_id: string | null }>('enter_pin', { p_pin: value })
      if (r.blocked) setError('Muitas tentativas. Espere 15 minutos.')
      else if (!r.match_id) setError('Esse PIN não abre nenhuma partida. Confira no grupo.')
      else go(`/partida/${r.match_id}`)
    } catch (e) {
      setError((e as Error).message)
    }
  }
  // Pelo link do grupo o PIN já vem pronto.
  useEffect(() => {
    if (initial.length === 6) void enter(initial)
    // eslint-disable-next-line
  }, [])

  return (
    <div className="pin">
      <label htmlFor="pin">Entrar com o PIN da partida</label>
      <input
        id="pin" value={pin} inputMode="numeric" autoComplete="off" placeholder="000000" maxLength={6}
        aria-describedby={error ? 'pin-error' : undefined}
        onChange={(e) => {
          const v = e.target.value.replace(/\D/g, '').slice(0, 6)
          setPin(v)
          setError('')
          if (v.length === 6) void enter(v)
        }}
      />
      {error && <p className="error" id="pin-error" role="alert">{error}</p>}
    </div>
  )
}

export function EnterPin() {
  return (
    <main className="split">
      <header className="board">
        <TopBar to="/" label="Voltar" />
        <h1 className="big">Qual é o jogo?</h1>
      </header>
      <div className="stack"><PinForm initial={location.hash.slice(1).replace(/\D/g, '').slice(0, 6)} /></div>
    </main>
  )
}
