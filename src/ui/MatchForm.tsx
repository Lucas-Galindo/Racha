import { useEffect, useState, type FormEvent } from 'react'
import { useLocation } from 'wouter'
import { rpc } from '../lib/backend'
import { dateMask, duration, fromInput, parseDate, parseMoney, toInput, when } from '../lib/format'
import type { Match } from '../lib/types'
import { Field } from './bits'
import { TopBar } from './TopBar'

const LENGTHS = [60, 90, 120]
const two = (n: number) => String(n).padStart(2, '0')
const HOURS = Array.from({ length: 24 }, (_, i) => two(i))
const MINUTES = Array.from({ length: 12 }, (_, i) => two(i * 5))

/** Junta os campos do formulário. Null enquanto faltar algum. */
function startsAt(f: { date: string; hour: string; minute: string }): string | null {
  const day = parseDate(f.date)
  return day && f.hour ? fromInput(`${day}T${f.hour}:${f.minute}`) : null
}
const blank = { place: '', field: '', date: '', hour: '', minute: '00', min: 60, total: '', pix: '' }

export function MatchForm({ id }: { id?: string }) {
  const [, go] = useLocation()
  const [f, setF] = useState<typeof blank | null>(id ? null : blank)
  const [started, setStarted] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const set = (p: Partial<typeof blank>) => setF((x) => ({ ...x!, ...p }))

  useEffect(() => {
    if (!id) return
    rpc<Match>('get_match', { p_match: id })
      .then((m) => {
        if (!m.is_creator) return go(`/partida/${id}`, { replace: true })
        const [day, time] = toInput(m.starts_at).split('T')
        const [hour, minute] = time.split(':')
        const date = day.split('-').reverse().join('/')
        setStarted(new Date(m.starts_at) <= new Date())
        setF({ place: m.place, field: m.field_number, date, hour, minute, min: m.duration_min, total: ((m.total_cents ?? 0) / 100).toFixed(2).replace('.', ','), pix: m.pix_key ?? '' })
      })
      .catch((e) => setError(e.message))
  }, [id, go])

  async function save(e: FormEvent) {
    e.preventDefault()
    if (!f) return
    const cents = parseMoney(f.total)
    if (f.place.trim().length < 2) return setError('Diga onde vai ser o jogo.')
    if (!parseDate(f.date)) return setError('Escreva a data assim: dia/mês/ano, como 02/01/2027.')
    const starts = startsAt(f)
    if (!starts) return setError('Escolha a hora do jogo.')
    if (!(f.min >= 10 && f.min <= 600)) return setError('A duração vai de 10 a 600 minutos.')
    if (cents === null) return setError('Escreva o valor assim: 250 ou 250,50.')
    setBusy(true)
    setError('')
    const args = {
      p_place: f.place, p_field: f.field, p_starts_at: starts,
      p_duration: f.min, p_total_cents: cents, p_pix: f.pix,
    }
    try {
      const to = id ?? (await rpc<string>('create_match', args))
      if (id) await rpc('update_match', { p_match: id, ...args })
      go(`/partida/${to}`, { replace: true })
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
    }
  }

  const starts = f && startsAt(f)
  const w = starts ? when(starts) : null

  return (
    <main className="split">
      <header className="board">
        <TopBar to={id ? `/partida/${id}` : '/'} label="Voltar" />
        <h1 className="big">{id ? 'Editar partida' : 'Marcar o jogo'}</h1>
        {!id && <p>Ao criar, você recebe um PIN para mandar no grupo.</p>}
      </header>
      {f ? (
        <form onSubmit={save} className="stack" noValidate>
          <Field label="Local"><input value={f.place} onChange={(e) => set({ place: e.target.value })} maxLength={80} /></Field>
          <div className="pair">
            <Field label="Data">
              <input inputMode="numeric" placeholder="dd/mm/aaaa" maxLength={10} value={f.date} disabled={started} onChange={(e) => set({ date: dateMask(e.target.value) })} />
            </Field>
            <fieldset className="clock" disabled={started}>
              <legend>Horário</legend>
              <select aria-label="Hora, de 00 a 23" value={f.hour} onChange={(e) => set({ hour: e.target.value })}>
                <option value="" disabled>--</option>
                {HOURS.map((h) => <option key={h} value={h}>{h}h</option>)}
              </select>
              <select aria-label="Minutos" value={f.minute} onChange={(e) => set({ minute: e.target.value })}>
                {[...new Set([...MINUTES, f.minute])].sort().map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </fieldset>
          </div>
          <p className="hint" role="status">{w ? `${w.weekday}, ${w.day} de ${w.month}, às ${w.time} no horário de Brasília.` : 'Horário de Brasília, de 00h a 23h.'}</p>
          <div className="pair">
            <Field label="Número do campo"><input value={f.field} onChange={(e) => set({ field: e.target.value })} maxLength={12} /></Field>
            <Field label="Duração em minutos"><input type="number" inputMode="numeric" min={10} max={600} value={f.min || ''} onChange={(e) => set({ min: Number(e.target.value) })} /></Field>
          </div>
          <div className="chips" role="group" aria-label="Durações comuns">
            {LENGTHS.map((n) => (
              <button type="button" key={n} aria-pressed={f.min === n} onClick={() => set({ min: n })}>{duration(n)}</button>
            ))}
          </div>
          <Field label="Valor total do campo" hint={started ? 'O valor só podia mudar até o horário do jogo.' : 'Só você vê. Dá para mudar até o horário do jogo.'}>
            <input inputMode="decimal" placeholder="R$ 0,00" value={f.total} disabled={started} onChange={(e) => set({ total: e.target.value })} />
          </Field>
          <Field label="Chave Pix (opcional)"><input value={f.pix} onChange={(e) => set({ pix: e.target.value })} maxLength={120} autoCapitalize="none" /></Field>
          {error && <p className="error" role="alert">{error}</p>}
          <button className="btn go" disabled={busy}>{id ? 'Salvar partida' : 'Criar partida'}</button>
        </form>
      ) : <div className="stack">{error && <p className="error" role="alert">{error}</p>}</div>}
    </main>
  )
}
