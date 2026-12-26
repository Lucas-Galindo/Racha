import { duration, fieldName, money, when } from './format'
import { TEAMS } from './rules'
import type { Match } from './types'

function header(m: Match): string[] {
  const w = when(m.starts_at)
  return [
    `⚽ *Futebol de ${w.weekday}, ${w.date}*`,
    `🕗 ${w.time} (${duration(m.duration_min)})`,
    `📍 ${[m.place, fieldName(m.field_number)].filter(Boolean).join(', ')}`,
  ]
}

export function teamsText(m: Match): string {
  const byId = new Map(m.entries.map((e) => [e.id, e]))
  const line = (id: string) => {
    const e = byId.get(id)
    return e ? `• ${e.name}${e.position === 'goleiro' ? ' 🧤' : ''}` : ''
  }
  const lines = [...header(m), `👥 ${m.entries.filter((e) => e.playing).length} jogadores`]
  m.draw?.teams.forEach((team, i) => {
    lines.push('', `${TEAMS[i].emoji} *Time ${TEAMS[i].name}*`, ...team.map(line))
  })
  if (m.draw?.keepers.length) lines.push('', '🧤 *Goleiros fixos*', ...m.draw.keepers.map(line))
  const waiting = m.entries.filter((e) => !e.playing)
  if (waiting.length) lines.push('', '⏳ *Na espera*', ...waiting.map((e) => line(e.id)))
  return lines.join('\n')
}

export function inviteText(m: Match, origin: string): string {
  return [
    ...header(m),
    '',
    'Confirme sua presença:',
    `${origin}/entrar#${m.pin}`,
    `PIN: *${m.pin}*`,
  ].join('\n')
}

export function duesText(m: Match, names: string[], origin: string): string {
  return [
    ...header(m),
    '',
    `💰 Ficou *${money(m.share_cents ?? 0)}* por pessoa`,
    ...(m.pix_key ? [`Pix: ${m.pix_key}`] : []),
    '',
    '*Falta pagar*',
    ...names.map((n) => `• ${n}`),
    '',
    'Pagou? Toque em "Já paguei" na partida:',
    `${origin}/partida/${m.id}`,
  ].join('\n')
}

const NOT_NAMES =
  /^(lista|futebol|fut|jogo|pelada|racha|data|dia|hora|horario|horário|local|campo|quadra|valor|pix|pin|goleiros?|linha|suplentes?|reservas?|espera|na espera|confirmados?|presen[cç]a|jogadores|times?|total|link)(?![\p{L}])/iu
const WEEKDAY = /^(segunda|ter[cç]a|quarta|quinta|sexta|s[aá]bado|domingo)(?![\p{L}])/iu
const HEADINGS = /^(goleiros?|linha|suplentes?|reservas?|espera|confirmados?)\s*:\s*(.+)$/iu

/**
 * Tira os nomes de uma lista copiada do WhatsApp. Se houver linhas numeradas,
 * só elas contam, porque o resto costuma ser título, local e horário.
 */
export function parseList(text: string): string[] {
  const lines = text
    .normalize('NFC')
    .split(/\r?\n/)
    // "[26/12 10:32] Fulano: " aparece quando se copiam várias mensagens.
    .map((l) => l.replace(/[\u200e\u200f\u2060\ufeff]/g, '').replace(/^\s*\[[^\]]*\d:\d\d[^\]]*\]\s*[^:]+:\s*/, ''))
  const numbered = /^\s*[*_~]*\(?\d{1,2}(?:\s*[-.)\]–:º°]+|\ufe0f?\u20e3|\s)\s*(?!\d)/u
  const isNumbered = (l: string) => numbered.test(l) && !/^\s*\d{1,2}\s*(h\b|hs\b|horas?|de\s|jogadores|pessoas|times)/i.test(l)
  const useNumbers = lines.filter((l) => isNumbered(l) && /\p{L}/u.test(l)).length >= 2
  const seen = new Set<string>()
  const names: string[] = []
  for (const raw of lines) {
    if (useNumbers && !isNumbered(raw)) continue
    let l = raw.replace(numbered, '')
    const h = l.match(HEADINGS)
    const parts = (h ? h[2] : l).split(/[,;]/)
    for (const part of parts) {
      l = part
        .replace(/https?:\S+/g, '')
        .replace(/\([^)]*\)/g, ' ')
        .replace(/[^\p{L}\p{M}\d@._' -]/gu, ' ')
        .replace(/_/g, (_c, i: number, s: string) => (/\w/.test(s[i - 1] ?? '') && /\w/.test(s[i + 1] ?? '') ? '_' : ' '))
        .replace(/\s+/g, ' ')
        .replace(/^[\s.\-']+|[\s.\-']+$/g, '')
      if (!/\p{L}{2}/u.test(l) || l.length > 40) continue
      if (!useNumbers && (NOT_NAMES.test(l) || WEEKDAY.test(l) || /\d{1,2}\s*(h|:|\/)/i.test(part))) continue
      const key = l.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      names.push(l)
    }
  }
  return names.slice(0, 60)
}
