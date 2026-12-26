import { fieldName, labels, when } from './format'
import { balance, bests, clock, doneRounds, lineup, number, standings, teamStat } from './results'
import { TEAMS } from './rules'
import { GRADES, type Match, type Round } from './types'

const [W, H] = [1080, 1528]
const C = { granite: '#3c493f', paper: '#f0f7f4', ink: '#242d27', soft: '#55635a', ash: '#b3bfb8', star: '#f6c12d', deep: '#334037' }
const TEAM = [
  { bg: '#ec0b43', fg: '#ffffff' },
  { bg: '#2081c3', fg: '#ffffff' },
  { bg: '#ffffff', fg: C.ink },
]
const display = (px: number, weight = 850) => `${weight} ${px}px "Anybody Variable", sans-serif`
const body = (px: number, weight = 500) => `${weight} ${px}px "Schibsted Grotesk Variable", sans-serif`

type Ctx = CanvasRenderingContext2D
type Align = 'left' | 'center' | 'right'

function write(c: Ctx, text: string, x: number, y: number, font: string, color: string, align: Align = 'left', max?: number) {
  c.font = font
  c.fillStyle = color
  c.textAlign = align
  if (max) while (text.length > 2 && c.measureText(text).width > max) text = `${text.replace(/…$/, '').slice(0, -1).trimEnd()}…`
  c.fillText(text, x, y)
}

function wrap(c: Ctx, text: string, font: string, max: number, lines: number): string[] {
  c.font = font
  const out: string[] = []
  let line = ''
  for (const word of text.split(' ')) {
    const next = line ? `${line} ${word}` : word
    if (c.measureText(next).width <= max) { line = next; continue }
    if (out.length === lines - 1) { out.push(`${line}…`); return out }
    out.push(line)
    line = word
  }
  return line ? [...out, line] : out
}

const dashes = (c: Ctx, y: number) => {
  c.save()
  c.strokeStyle = C.granite
  c.lineWidth = 3
  c.setLineDash([12, 10])
  c.beginPath()
  c.moveTo(110, y)
  c.lineTo(W - 110, y)
  c.stroke()
  c.restore()
}

/** Folha com a borda serrilhada de cupom, sobre o verde do campo. */
function sheet(): [HTMLCanvasElement, Ctx] {
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const c = canvas.getContext('2d')!
  c.fillStyle = C.granite
  c.fillRect(0, 0, W, H)
  const [l, r, t, b, step] = [54, W - 54, 44, H - 44, 27]
  c.fillStyle = C.paper
  c.beginPath()
  c.moveTo(l, t + 18)
  for (let x = l, up = true; x < r; x += step, up = !up) c.lineTo(Math.min(r, x + step), up ? t : t + 18)
  c.lineTo(r, b - 18)
  for (let x = r, up = true; x > l; x -= step, up = !up) c.lineTo(Math.max(l, x - step), up ? b : b - 18)
  c.closePath()
  c.fill()
  c.textBaseline = 'alphabetic'
  return [canvas, c]
}

function dotted(c: Ctx, y: number, left: string, middle: string, right: string) {
  write(c, left, 110, y, body(28), C.ink)
  const from = 110 + c.measureText(left).width + 14
  write(c, right, W - 110, y, display(36), C.ink, 'right')
  write(c, middle, W - 180, y, body(28, 700), C.ink, 'right', W - 180 - from - 40)
  const to = W - 180 - c.measureText(middle).width - 14
  c.fillStyle = C.soft
  for (let x = from; x < to; x += 12) c.fillRect(x, y - 3, 3, 3)
}

function panel(c: Ctx, team: number, x: number, y: number, w: number, h: number) {
  c.fillStyle = TEAM[team].bg
  c.fillRect(x, y, w, h)
  if (team === 2) { c.strokeStyle = C.granite; c.lineWidth = 4; c.strokeRect(x + 2, y + 2, w - 4, h - 4) }
}

/** O quadro geral: rótulos no meio com 2 times, ou na primeira coluna com 3. */
function board(c: Ctx, m: Match, y: number): number {
  const rows = [...standings(m)].sort((a, b) => a.team - b.team)
  const last = doneRounds(m).at(-1)
  const teams = last ? lineup(m, last) : m.draw?.teams ?? []
  const stat = (t: number, id: 'goals' | 'assists' | (typeof GRADES)[number]['id']) => { const v = teamStat(m, teams[t] ?? [], id); return v === null ? '–' : number(v) }
  const lines: [string, (t: number) => string][] = [
    ['Empates', (t) => String(rows[t].draws)],
    ['Gols feitos', (t) => String(rows[t].for)],
    ['Gols sofridos', (t) => String(rows[t].against)],
    ['Saldo de gols', (t) => balance(rows[t])],
    ['Assistências', (t) => stat(t, 'assists')],
    ...GRADES.map((g) => [g.label, (t: number) => stat(t, g.id)] as [string, (t: number) => string]),
  ]
  const [x0, full, top, step] = [110, W - 220, 170, 46]
  const h = top + lines.length * step + 22
  const two = rows.length === 2
  const label = 300
  const w = (full - label) / rows.length
  const xs = rows.map((_, i) => (two ? (i ? x0 + w + label : x0) : x0 + label + i * w))
  const lx = two ? x0 + w : x0
  c.fillStyle = C.granite
  c.fillRect(lx, y, label, h)
  write(c, 'Rodadas', lx + label / 2, y + 76, display(38), C.paper, 'center')
  write(c, 'vencidas', lx + label / 2, y + 118, display(38), C.paper, 'center')
  rows.forEach((r, i) => {
    panel(c, r.team, xs[i], y, w, h)
    write(c, TEAMS[r.team].name, xs[i] + w / 2, y + 48, display(two ? 34 : 28, 800), TEAM[r.team].fg, 'center')
    write(c, String(r.wins), xs[i] + w / 2, y + 145, display(100, 900), TEAM[r.team].fg, 'center')
  })
  lines.forEach(([name, value], n) => {
    const ly = y + top + n * step
    c.fillStyle = n % 2 ? C.granite : C.deep
    c.fillRect(lx, ly, label, step)
    write(c, name, lx + label / 2, ly + 32, body(25, 650), C.paper, 'center')
    rows.forEach((r, i) => write(c, value(r.team), xs[i] + w / 2, ly + 34, display(31, 800), TEAM[r.team].fg, 'center'))
  })
  return y + h
}

function roundBoard(c: Ctx, m: Match, r: Round, n: number, y: number, h: number) {
  const names = labels(m.entries)
  const [x0, w, mid] = [110, 322, W - 220 - 644]
  ;[r.a, r.b].forEach((t, side) => {
    const x = side ? x0 + w + mid : x0
    panel(c, t, x, y, w, h)
    const fg = TEAM[t].fg
    write(c, TEAMS[t].name, x + w / 2, y + 40, display(30, 800), fg, 'center')
    write(c, String(side ? r.score_b : r.score_a), x + w / 2, y + 142, display(112, 900), fg, 'center')
    const who = (lineup(m, r)[t] ?? []).map((id) => names.get(id)).filter(Boolean).join(', ')
    wrap(c, who, body(21, 550), w - 32, 3).forEach((l, i) => write(c, l, x + w / 2, y + 180 + i * 26, body(21, 550), fg, 'center'))
  })
  c.fillStyle = C.granite
  c.fillRect(x0 + w, y, mid, h)
  const cx = x0 + w + mid / 2
  const over = Math.max(r.score_a, r.score_b) >= (m.goal_limit ?? 3)
  write(c, 'Rodada', cx, y + 64, display(30, 800), C.paper, 'center')
  write(c, String(n), cx, y + 146, display(84, 900), C.star, 'center')
  if (r.elapsed_ms) write(c, clock(r.elapsed_ms), cx, y + 194, display(32, 800), C.paper, 'center')
  if (r.elapsed_ms) write(c, over ? 'acabou nos gols' : r.elapsed_ms >= (m.round_min ?? 7) * 60e3 ? 'acabou no tempo' : 'encerrada antes', cx, y + 228, body(21), C.paper, 'center')
}

const PER_PAGE = 5

/** Desenha o comprovante inteiro, uma tela por página. Quanto mais rodadas, mais quadros. */
export async function drawReceipt(m: Match): Promise<HTMLCanvasElement[]> {
  await Promise.all([display(40), display(40, 900), display(40, 800), body(28), body(28, 700), body(28, 550)].map((f) => document.fonts.load(f)))
  const w = when(m.starts_at)
  const rounds = doneRounds(m)
  const pages: HTMLCanvasElement[] = []

  const [first, c] = sheet()
  write(c, 'racha', 106, 168, display(104, 900), C.ink)
  write(c, 'Comprovante do jogo', W - 110, 128, display(34, 800), C.ink, 'right')
  write(c, `${w.weekday}, ${w.day} de ${w.month}, ${w.time}`, W - 110, 168, body(27), C.ink, 'right')
  write(c, [m.place, fieldName(m.field_number)].filter(Boolean).join(', '), 110, 226, body(30, 700), C.ink, 'left', W - 220)
  write(c, `${rounds.length} ${rounds.length === 1 ? 'rodada' : 'rodadas'}, ${m.entries.filter((e) => e.playing).length} jogadores. Organizado por ${m.creator_name}.`, 110, 266, body(26), C.soft, 'left', W - 220)
  dashes(c, 300)
  let y = board(c, m, 334) + 40
  dashes(c, y)
  y += 60
  write(c, 'Melhores da partida', 110, y, display(40), C.ink)
  y += 56
  const best = bests(m)
  const short = labels(m.entries)
  if (!best.length) write(c, 'Ninguém preencheu os números ainda.', 110, y, body(28), C.soft)
  for (const b of best) {
    dotted(c, y, b.label, b.who.length > 3 ? `${b.who.length} jogadores empatados` : b.who.map((e) => (b.who.length > 1 ? short.get(e.id) : e.name)).join(', '), String(b.value))
    y += 50
  }
  pages.push(first)

  for (let i = 0; i < rounds.length; i += PER_PAGE) {
    const [page, p] = sheet()
    write(p, 'Resultado das rodadas', 110, 130, display(44), C.ink)
    rounds.slice(i, i + PER_PAGE).forEach((r, k) => roundBoard(p, m, r, i + k + 1, 160 + k * 262, 246))
    pages.push(page)
  }
  return pages
}

export const jpeg = (canvas: HTMLCanvasElement) =>
  new Promise<Blob>((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error('Não consegui gerar o comprovante.'))), 'image/jpeg', 0.92))
