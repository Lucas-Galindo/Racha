import { useState } from 'react'
import { rpc } from '../lib/backend'
import type { Entry } from '../lib/types'
import { LevelPicker, oops } from './bits'

/** Mostra a escolha na hora e devolve a anterior se o banco recusar. */
export function Level({ matchId, entry, label, onSaved }: { matchId: string; entry: Entry; label?: string; onSaved: () => Promise<void> }) {
  const [draft, setDraft] = useState<number | null>(null)
  const value = draft ?? entry.stars ?? 0

  async function save(stars: number) {
    setDraft(stars)
    try {
      await rpc('set_level', { p_match: matchId, p_entry: entry.id, p_stars: stars })
      await onSaved()
    } catch (e) {
      oops(e)
    }
    // Um toque mais novo pode ter chegado enquanto este salvava.
    setDraft((d) => (d === stars ? null : d))
  }

  return (
    <div className="level-row">
      <span><strong>{label ?? entry.name}</strong>
        <small>{entry.guest ? 'Convidado' : entry.self_stars === value ? 'Igual ao cadastro' : `No cadastro: ${entry.self_stars}`}</small></span>
      <LevelPicker name={entry.name} value={value} onChange={(n) => void save(n)} />
    </div>
  )
}
