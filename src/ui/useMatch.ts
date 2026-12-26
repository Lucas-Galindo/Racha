import { useCallback, useEffect, useRef, useState } from 'react'
import { rpc } from '../lib/backend'
import type { Match, Round } from '../lib/types'
import { oops, toast } from './bits'

type Live = Pick<Match, 'now' | 'finished_at' | 'started_at'> & { rounds: Round[] }

/** Mantém a partida em dia. Com `live`, busca só o placar a cada 3 segundos e o resto de vez em quando. */
export function useMatch(id: string, live = false) {
  const [m, setM] = useState<Match | null>(null)
  const [failed, setFailed] = useState('')
  const [busy, setBusy] = useState(false)
  const skew = useRef(0)
  // Resposta de uma busca antiga não pode apagar o que uma ação acabou de mudar.
  const turn = useRef(0)

  const load = useCallback(async () => {
    const mine = ++turn.current
    const next = await rpc<Match>('get_match', { p_match: id })
    if (mine !== turn.current) return
    if (next.now) skew.current = Date.parse(next.now) - Date.now()
    setM(next)
    setFailed('')
  }, [id])

  const peek = useCallback(async () => {
    const mine = ++turn.current
    const next = await rpc<Live>('live', { p_match: id })
    if (mine !== turn.current) return
    skew.current = Date.parse(next.now!) - Date.now()
    setM((old) => {
      if (!old) return old
      if (next.rounds.some((r) => !old.lineups?.[r.draw_id]) || next.finished_at !== old.finished_at || next.started_at !== old.started_at) void load().catch(() => {})
      return { ...old, rounds: next.rounds }
    })
  }, [id, load])

  useEffect(() => {
    load().catch((e) => setFailed(e.message))
    let n = 0
    const seen = () => document.visibilityState === 'visible'
    const t = setInterval(() => {
      if (seen()) (live && ++n % 10 ? peek() : load()).catch(() => {})
    }, live ? 3000 : 8000)
    const back = () => seen() && load().catch(() => {})
    document.addEventListener('visibilitychange', back)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', back) }
  }, [load, peek, live])

  async function act(work: () => Promise<unknown>, done?: string): Promise<boolean> {
    setBusy(true)
    try {
      await work()
      await load()
      if (done) toast(done)
      return true
    } catch (e) {
      oops(e)
      await load().catch(() => {})
      return false
    } finally {
      setBusy(false)
    }
  }
  return { m, failed, busy, load, act, skew }
}
