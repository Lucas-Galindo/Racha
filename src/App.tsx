import { useCallback, useEffect, useState } from 'react'
import { Redirect, Route, Switch, useLocation } from 'wouter'
import { backend, rpc } from './lib/backend'
import { BASE } from './lib/base'
import type { Me } from './lib/types'
import { Toaster } from './ui/bits'
import { EnterPin } from './ui/EnterPin'
import { Home } from './ui/Home'
import { DataPage } from './ui/DataPage'
import { LivePage } from './ui/LivePage'
import { Login } from './ui/Login'
import { MatchForm } from './ui/MatchForm'
import { MatchPage } from './ui/MatchPage'
import { PlayerPage } from './ui/PlayerPage'
import { Profile } from './ui/Profile'
import { Session } from './ui/session'
import { Signup } from './ui/Signup'

const NEXT = `racha-next${BASE}`

export function App() {
  const [me, setMe] = useState<Me | null | undefined>(undefined)
  const [demo, setDemo] = useState(false)
  const [failed, setFailed] = useState('')
  const [path, go] = useLocation()

  const reload = useCallback(async () => {
    try {
      const b = await backend()
      setDemo(b.demo)
      setMe((await b.signedIn()) ? await rpc<Me | null>('me') : null)
      setFailed('')
    } catch (e) {
      setFailed((e as Error).message)
    }
  }, [])
  useEffect(() => void reload(), [reload])

  const entered = useCallback(async () => {
    await reload()
    go(sessionStorage.getItem(NEXT) ?? '/', { replace: true })
    sessionStorage.removeItem(NEXT)
  }, [reload, go])

  if (failed)
    return (
      <main className="page stop">
        <h1>Não abriu</h1>
        <p>{failed}</p>
        <button className="btn" onClick={() => void reload()}>Tentar de novo</button>
      </main>
    )
  if (me === undefined) return <div className="boot" role="status" aria-label="Carregando"><i /><i />{BASE && <p>Montando a demonstração. A primeira vez leva alguns segundos.</p>}</div>

  if (!me) {
    const open = path === '/login' || path === '/cadastro'
    // Guarda o link da partida para voltar nele depois de entrar.
    if (!open) {
      if (path !== '/') sessionStorage.setItem(NEXT, path + location.hash)
      return <Redirect to="/login" replace />
    }
    return (
      <>
        {path === '/cadastro' ? <Signup onDone={entered} /> : <Login demo={demo} onDone={entered} />}
        <Toaster />
      </>
    )
  }

  return (
    <Session.Provider value={{ me, reload }}>
      {demo && <p className="demo-bar">Demonstração, com jogadores inventados. <button onClick={() => { localStorage.setItem('racha-demo-reset', '1'); location.assign(`${BASE}/`) }}>Recomeçar</button></p>}
      <Switch>
        <Route path="/" component={Home} />
        <Route path="/entrar" component={EnterPin} />
        <Route path="/nova">{() => <MatchForm />}</Route>
        <Route path="/partida/:id/editar">{(p) => <MatchForm id={p.id} />}</Route>
        <Route path="/partida/:id/ao-vivo">{(p) => <LivePage key={p.id} id={p.id} />}</Route>
        <Route path="/partida/:id/dados">{(p) => <DataPage key={p.id} id={p.id} />}</Route>
        <Route path="/partida/:id">{(p) => <MatchPage key={p.id} id={p.id} />}</Route>
        <Route path="/jogador/:id">{(p) => <PlayerPage key={p.id} id={p.id} />}</Route>
        <Route path="/perfil" component={Profile} />
        <Route><Redirect to="/" replace /></Route>
      </Switch>
      <Toaster />
    </Session.Provider>
  )
}
