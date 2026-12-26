import { phoneMask } from '../lib/format'
import type { Position } from '../lib/types'
import { Disc, Field, oops, PositionPicker, StarPicker, Stars } from './bits'
import { squarePhoto } from './photos'

export interface PlayerForm {
  full_name: string
  phone: string
  email: string
  stars: number
  position: Position | ''
  photo: string | null
}

/** O disco do topo vai se montando conforme a pessoa preenche. */
export function DiscPreview({ form, set }: { form: PlayerForm; set: (p: Partial<PlayerForm>) => void }) {
  return (
    <div className="preview">
      <label className="preview-disc">
        <Disc name={form.full_name || '?'} photo={form.photo ?? undefined} tint="red" keeper={form.position === 'goleiro'} />
        <input
          type="file"
          accept="image/*"
          aria-label="Escolher foto de perfil"
          onChange={(e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (file) squarePhoto(file).then((photo) => set({ photo })).catch(oops)
          }}
        />
        <span>{form.photo ? 'Trocar foto' : 'Pôr foto'}</span>
      </label>
      {form.stars > 0 && <Stars value={form.stars} />}
      {form.photo && <button type="button" className="textlink light" onClick={() => set({ photo: null })}>Tirar foto</button>}
    </div>
  )
}

export function PlayerFields({ form, set, children }: {
  form: PlayerForm
  set: (p: Partial<PlayerForm>) => void
  children?: React.ReactNode
}) {
  return (
    <>
      <Field label="Nome completo">
        <input value={form.full_name} onChange={(e) => set({ full_name: e.target.value })} autoComplete="name" maxLength={80} required />
      </Field>
      {children}
      <Field label="Telefone com DDD" hint="Só quem organiza a sua partida vê.">
        <input value={form.phone} onChange={(e) => set({ phone: phoneMask(e.target.value) })} type="tel" inputMode="tel" autoComplete="tel" required />
      </Field>
      <Field label="E-mail (opcional)">
        <input value={form.email} onChange={(e) => set({ email: e.target.value })} type="email" autoComplete="email" />
      </Field>
      <StarPicker value={form.stars} onChange={(stars) => set({ stars })} />
      <PositionPicker value={form.position} onChange={(position) => set({ position })} />
    </>
  )
}
