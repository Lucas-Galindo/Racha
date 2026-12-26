import { allRules } from '../lib/rules'
import type { Match } from '../lib/types'
import { Sheet } from './bits'

export const RulesSheet = ({ m, onClose }: { m: Match; onClose: () => void }) => (
  <Sheet title="Regras do jogo" onClose={onClose}>
    <ol className="rules">{allRules(m.goal_limit ?? 3, m.round_min ?? 7, m.rules ?? null).map((r, i) => <li key={i}>{r}</li>)}</ol>
    <button className="btn go" onClick={onClose}>Entendi</button>
  </Sheet>
)
