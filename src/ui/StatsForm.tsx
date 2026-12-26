import { useId, useState } from 'react'
import { rpc } from '../lib/backend'
import { GRADES, type Entry, type GradeKey, type Match, type StatKey } from '../lib/types'
import { oops, toast } from './bits'

export function Stepper({ label, value, onChange, max = 50, disabled }: { label: string; value: number; onChange: (n: number) => void; max?: number; disabled?: boolean }) {
  return (
    <div className="stepper" role="group" aria-label={label}>
      <button type="button" disabled={disabled || value <= 0} onClick={() => onChange(value - 1)} aria-label={`Tirar 1 de ${label}`}>−</button>
      <output aria-live="polite">{value}</output>
      <button type="button" disabled={disabled || value >= max} onClick={() => onChange(value + 1)} aria-label={`Somar 1 em ${label}`}>+</button>
    </div>
  )
}

function Grade({ label, value, onChange, disabled }: { label: string; value: number | null; onChange: (n: number) => void; disabled?: boolean }) {
  const id = useId()
  return (
    <fieldset className="grade" disabled={disabled}>
      <legend>{label}</legend>
      <div>
        {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
          <label key={n} className={value !== null && n <= value ? 'on' : ''}>
            <input type="radio" name={id} checked={value === n} onChange={() => onChange(n)} />{n}
          </label>
        ))}
      </div>
    </fieldset>
  )
}

/** O próprio jogador preenche os números dele. Para os outros, é a correção de quem organiza. */
export function StatsForm({ m, entry, onSaved }: { m: Match; entry: Entry; onSaved: () => Promise<unknown> | void }) {
  const saved = m.stats?.[entry.id]
  const own = entry.id === m.my_entry
  const [edit, setEdit] = useState<Partial<Record<StatKey, number>>>({})
  const [busy, setBusy] = useState(false)
  const of = (k: StatKey) => edit[k] ?? saved?.[k] ?? null
  const locked = (k: StatKey) => own && !!saved?.fixed.includes(k)
  const set = (k: StatKey, n: number) => setEdit((x) => ({ ...x, [k]: n }))
  const fixed = saved?.fixed ?? []

  async function save(stats: Partial<Record<StatKey, number | null>>, done: string) {
    setBusy(true)
    try {
      await rpc('save_stats', { p_match: m.id, p_entry: entry.id, p_stats: stats })
      setEdit({})
      toast(done)
      await onSaved()
    } catch (e) { oops(e) }
    setBusy(false)
  }

  return (
    <div className="stats-form">
      {(['goals', 'assists'] as const).map((k) => (
        <div className="stat-line" key={k}>
          <strong>{k === 'goals' ? 'Gols' : 'Assistências'}</strong>
          <Stepper label={k === 'goals' ? 'gols' : 'assistências'} value={of(k) ?? 0} onChange={(n) => set(k, n)} disabled={locked(k)} />
        </div>
      ))}
      {m.over
        ? GRADES.map((g) => <Grade key={g.id} label={g.label} value={of(g.id as GradeKey)} onChange={(n) => set(g.id, n)} disabled={locked(g.id)} />)
        : <p className="hint">As notas de drible, passe e defesa abrem no fim do jogo.</p>}
      {own && fixed.length > 0 && <p className="hint">O que está apagado foi corrigido por quem organiza.</p>}
      <button type="button" className="btn go" disabled={busy || !Object.keys(edit).length} onClick={() => void save(edit, own ? 'Seus números foram salvos.' : 'Números corrigidos.')}>
        {own ? 'Salvar meus números' : 'Salvar correção'}
      </button>
      {!own && !entry.guest && fixed.length > 0 && (
        <button type="button" className="textlink" disabled={busy} onClick={() => void save(Object.fromEntries(fixed.map((k) => [k, null])), 'Voltou a valer o que o jogador preencheu.')}>
          Desfazer minhas correções
        </button>
      )}
    </div>
  )
}
