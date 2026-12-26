import { useLocation } from 'wouter'
import { rpc } from '../lib/backend'
import type { Match } from '../lib/types'
import { Sheet } from './bits'

export function FinishSheet({ m, busy, act, onClose }: { m: Match; busy: boolean; act: (work: () => Promise<unknown>, done?: string) => Promise<boolean>; onClose: () => void }) {
  const [, go] = useLocation()
  return (
    <Sheet title="Finalizar a partida?" onClose={onClose}>
      <p>{m.rounds?.some((r) => !r.ended) ? 'A rodada em andamento acaba com o placar de agora. ' : ''}Depois disso, cada jogador dá as notas e o comprovante fica pronto. Você ainda pode corrigir os placares ou reabrir a partida.</p>
      <button className="btn go" disabled={busy} onClick={async () => { if (await act(() => rpc('finish_match', { p_match: m.id, p_done: true }), 'Partida finalizada.')) go(`/partida/${m.id}/dados`) }}>Finalizar partida</button>
      <button className="textlink" onClick={onClose}>Continuar jogando</button>
    </Sheet>
  )
}
