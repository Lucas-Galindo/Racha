const TZ = 'America/Sao_Paulo'
const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, ...o })

const weekdayFmt = fmt({ weekday: 'long' })
const dayFmt = fmt({ day: '2-digit' })
const monthFmt = fmt({ month: 'long' })
const timeFmt = fmt({ hour: '2-digit', minute: '2-digit' })
const dateFmt = fmt({ day: '2-digit', month: '2-digit' })

export function when(iso: string) {
  const d = new Date(iso)
  const [h, m] = timeFmt.format(d).split(':')
  return {
    weekday: weekdayFmt.format(d).replace('-feira', ''),
    day: dayFmt.format(d),
    month: monthFmt.format(d),
    date: dateFmt.format(d),
    time: m === '00' ? `${Number(h)}h` : `${Number(h)}h${m}`,
  }
}

export function duration(min: number): string {
  const h = Math.floor(min / 60)
  const m = min % 60
  return [h && `${h}h`, m && `${m}${h ? '' : ' min'}`].filter(Boolean).join('')
}

export const fieldName = (n: string) => (n ? (/^\d+$/.test(n) ? `Campo ${n}` : n) : '')

const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })
export const money = (cents: number) => brl.format(cents / 100)

/** Aceita "250", "250,50" e "1.250,00". */
export function parseMoney(text: string): number | null {
  const t = text.replace(/[R$\s]/g, '')
  if (!t) return 0
  const normal = t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t.replace(/\.(?=\d{3}(\D|$))/g, '')
  return /^\d+(\.\d{1,2})?$/.test(normal) ? Math.round(Number(normal) * 100) : null
}

/** O campo datetime-local fala em horário de Brasília, que não tem horário de verão. */
export const toInput = (iso: string) => new Date(new Date(iso).getTime() - 3 * 3600e3).toISOString().slice(0, 16)
export const fromInput = (v: string) => new Date(`${v}:00-03:00`).toISOString()

export function shortName(name: string): string {
  return name.trim().split(/\s+/)[0]
}

/** Nome curto para o campo; em nomes repetidos entra a inicial do sobrenome. */
export function labels(people: { id: string; name: string }[]): Map<string, string> {
  const seen = new Map<string, number>()
  for (const p of people) seen.set(shortName(p.name).toLowerCase(), (seen.get(shortName(p.name).toLowerCase()) ?? 0) + 1)
  return new Map(
    people.map((p) => {
      const parts = p.name.trim().split(/\s+/)
      const repeated = seen.get(parts[0].toLowerCase())! > 1 && parts.length > 1
      return [p.id, repeated ? `${parts[0]} ${parts.at(-1)![0]}.` : parts[0]]
    }),
  )
}

export function initials(name: string): string {
  const p = name.trim().split(/\s+/)
  return ((p[0]?.[0] ?? '') + (p.length > 1 ? p.at(-1)![0] : '')).toUpperCase()
}

export function phoneMask(v: string): string {
  const d = v.replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '').slice(0, 11)
  if (d.length < 3) return d
  const cut = d.length > 10 ? 7 : 6
  return `(${d.slice(0, 2)}) ${d.slice(2, cut)}${d.length > cut ? `-${d.slice(cut)}` : ''}`
}
