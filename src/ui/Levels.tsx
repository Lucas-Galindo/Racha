import { useState } from 'react'
import { rpc } from '../lib/backend'
import { number } from '../lib/results'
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

  async function undo() {
    try {
      await rpc('set_level', { p_match: matchId, p_entry: entry.id, p_stars: null })
      await onSaved()
    } catch (e) {
      oops(e)
    }
  }

  // Sem a migração 0003 o nível ainda não acompanha os jogos.
  const auto = entry.auto ?? undefined
  const note = entry.guest ? 'Convidado'
    : entry.manual ? `Você ajustou. No cadastro: ${entry.self_stars}`
    : auto !== undefined && auto !== entry.self_stars ? `Pelos jogos: ${number(auto)}. No cadastro: ${entry.self_stars}`
    : entry.self_stars === value ? 'Igual ao cadastro' : `No cadastro: ${entry.self_stars}`

  return (
    <div className="level-row">
      <span><strong>{label ?? entry.name}</strong>
        <small>{note}</small>{!entry.guest && entry.manual && auto !== undefined && <button type="button" className="textlink" onClick={() => void undo()}>Deixar no automático</button>}</span>
      <LevelPicker name={entry.name} value={value} onChange={(n) => void save(n)} />
    </div>
  )
}
