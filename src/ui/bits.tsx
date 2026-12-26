import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { initials } from '../lib/format'
import { POSITIONS, type Position } from '../lib/types'

/* Disco de futebol de botão: é assim que todo jogador aparece no app. */
export type Tint = 'red' | 'blue' | 'white' | 'plain' | 'wait'
export function Disc({ name, photo, tint = 'plain', keeper }: { name: string; photo?: string; tint?: Tint; keeper?: boolean }) {
  return (
    <span className={`disc t-${tint}${keeper ? ' keeper' : ''}`} aria-hidden="true">
      {photo ? <img src={photo} alt="" /> : <b>{initials(name)}</b>}
    </span>
  )
}

export function Stars({ value }: { value: number }) {
  return (
    <span className="stars" role="img" aria-label={`${value} de 5 estrelas`}>
      {[1, 2, 3, 4, 5].map((n) => <Star key={n} on={n <= value} />)}
    </span>
  )
}
const Star = ({ on }: { on: boolean }) => (
  <svg viewBox="0 0 24 24" className={on ? 'on' : ''} aria-hidden="true">
    <path d="M12 1.8l3 6.9 7.5.7-5.7 4.9 1.7 7.3L12 17.8l-6.5 3.8 1.7-7.3L1.500 9.400l7.500-.7z" />
  </svg>
)

export function StarPicker({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  const id = useId()
  return (
    <fieldset className="star-picker">
      <legend>Seu nível</legend>
      <div>
        {[1, 2, 3, 4, 5].map((n) => (
          <label key={n}>
            <input type="radio" name={id} checked={value === n} onChange={() => onChange(n)} aria-label={`${n} de 5`} />
            <Star on={n <= value} />
          </label>
        ))}
      </div>
      <p className="hint">{LEVELS[value]}. Quem organiza pode ajustar na partida.</p>
    </fieldset>
  )
}
/** Estrelas compactas para o organizador dar o nível de alguém. */
export function LevelPicker({ name, value, onChange }: { name: string; value: number; onChange: (n: number) => void }) {
  const id = useId()
  return (
    <div className="star-picker level" role="radiogroup" aria-label={`Nível de ${name}`}>
      <div>
        {[1, 2, 3, 4, 5].map((n) => (
          <label key={n}>
            <input type="radio" name={id} checked={value === n} onChange={() => onChange(n)} aria-label={`${n} de 5`} />
            <Star on={n <= value} />
          </label>
        ))}
      </div>
    </div>
  )
}

const LEVELS = ['Toque numa estrela', 'Estou começando', 'Jogo de vez em quando', 'Dou conta do recado', 'Jogo bem', 'Desequilibro']

/* A posição se escolhe tocando na região do campo. */
export function PositionPicker({ value, onChange }: { value: Position | ''; onChange: (p: Position) => void }) {
  const id = useId()
  return (
    <fieldset className="pos-picker">
      <legend>Onde você joga</legend>
      <div className="pos-pitch">
        <svg viewBox="0 0 200 84" preserveAspectRatio="none" aria-hidden="true">
          <path d="M0 0H200V84H0zM0 20H34V64H0M150 0V84M150 24a18 18 0 0 0 0 36" />
        </svg>
        {POSITIONS.map((p) => (
          <label key={p.id} className={`z-${p.id}`}>
            <input type="radio" name={id} checked={value === p.id} onChange={() => onChange(p.id)} />
            <span>{p.id === 'meio' ? 'Meio' : p.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  )
}

export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  useEffect(() => {
    const d = ref.current!
    if (!d.open) d.showModal()
    return () => d.close()
  }, [])
  return (
    <dialog
      ref={ref}
      className="sheet"
      aria-labelledby={id}
      onCancel={(e) => { e.preventDefault(); onClose() }}
      onClick={(e) => e.target === ref.current && onClose()}
    >
      <div className="sheet-in">
        <header>
          <h2 id={id}>{title}</h2>
          <button type="button" className="x" onClick={onClose} aria-label="Fechar">×</button>
        </header>
        {children}
      </div>
    </dialog>
  )
}

let push: (t: string) => void = () => {}
export const toast = (t: string) => push(t)
export const oops = (e: unknown) => toast((e as Error).message || 'Não deu certo. Tente de novo.')

export function Toaster() {
  const [msg, setMsg] = useState<{ t: string; n: number } | null>(null)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    push = (t) => setMsg((m) => ({ t, n: (m?.n ?? 0) + 1 }))
  }, [])
  useEffect(() => {
    if (!msg) return
    // Popover fica na camada de cima, visível mesmo com um diálogo aberto.
    const el = box.current!
    el.hidePopover?.()
    el.showPopover?.()
    const t = setTimeout(() => setMsg(null), 4200)
    return () => clearTimeout(t)
  }, [msg])
  return <div className="toast" role="status" popover="manual" ref={box} hidden={!msg}>{msg?.t}</div>
}

export async function copy(text: string, done: string) {
  try {
    await navigator.clipboard.writeText(text)
    toast(done)
  } catch {
    toast('Seu navegador não deixou copiar. Selecione o texto e copie.')
  }
}

export const Wordmark = () => (
  <span className="wordmark" role="img" aria-label="Racha">
    <span aria-hidden="true">racha</span>
    <span aria-hidden="true">racha</span>
  </span>
)
