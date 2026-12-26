import { describe, expect, it } from 'vitest'
import { cost, drawTeams, similarity, type DrawPlayer } from '../src/lib/draw'
import { dateMask, fromInput, labels, parseDate, parseMoney, phoneMask, toInput, when } from '../src/lib/format'
import { keepersFor } from '../src/lib/keepers'
import { makePdf } from '../src/lib/pdf'
import { balance, bests, clock, elapsed, standings, teamStat } from '../src/lib/results'
import { allRules, explainList } from '../src/lib/rules'
import type { Draw, Entry, Match, Position } from '../src/lib/types'
import { parseList, teamsText } from '../src/lib/whatsapp'

function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const POS: Position[] = ['defesa', 'meio', 'ataque', 'livre']
const squad = (n: number, r: () => number, gk = 0): DrawPlayer[] =>
  Array.from({ length: n }, (_, i) => ({ id: `p${i}`, stars: 1 + Math.floor(r() * 5), position: i < gk ? 'goleiro' : POS[Math.floor(r() * 4)] }))

describe('sorteio', () => {
  it('fica a até 1 estrela do ideal em times de 12 e 14', () => {
    const r = rng(1)
    for (let k = 0; k < 40; k++) {
      const ps = squad(k % 2 ? 12 : 14, r, k % 3)
      const d = drawTeams(ps, [], r)
      const sums = d.teams.map((t) => t.reduce((s, id) => s + ps.find((p) => p.id === id)!.stars, 0))
      const total = ps.reduce((s, p) => s + p.stars, 0)
      expect(Math.abs(sums[0] - sums[1])).toBeLessThanOrEqual((total % 2) + 2)
      expect(d.teams.map((t) => t.length)).toEqual([ps.length / 2, ps.length / 2])
      if (k % 3 === 2) for (const t of d.teams) expect(t.filter((id) => id === 'p0' || id === 'p1')).toHaveLength(1)
    }
  })
  it('acha a mesma qualidade que testar todas as divisões', () => {
    const r = rng(7)
    for (let k = 0; k < 6; k++) {
      const ps = squad(12, r)
      let best = Infinity
      for (let mask = 0; mask < 4096; mask++) {
        const a = ps.filter((_, i) => mask & (1 << i))
        if (a.length === 6) best = Math.min(best, cost([a, ps.filter((p) => !a.includes(p))]))
      }
      const d = drawTeams(ps, [], r)
      expect(cost(d.teams.map((t) => t.map((id) => ps.find((p) => p.id === id)!)))).toBeLessThanOrEqual(best + 4)
    }
  })
  it('monta 3 times e separa até 2 goleiros fixos', () => {
    const r = rng(3)
    const sizes = (n: number, gk: number) => {
      const d = drawTeams(squad(n, r, gk), [], r)
      expect(new Set([...d.teams.flat(), ...d.keepers]).size).toBe(n)
      return [d.keepers.length, d.teams.map((t) => t.length).sort().join()]
    }
    expect(sizes(20, 2)).toEqual([2, '6,6,6'])
    expect(sizes(20, 1)).toEqual([1, '6,6,7'])
    expect(sizes(20, 0)).toEqual([0, '6,7,7'])
    expect(sizes(20, 4)).toEqual([2, '6,6,6'])
    expect(sizes(19, 2)).toEqual([2, '5,6,6'])
  })
  it('sortear de novo muda os times', () => {
    const r = rng(9)
    const ps = squad(14, r)
    const a = drawTeams(ps, [], r)
    for (let i = 0; i < 10; i++) expect(similarity(drawTeams(ps, a.teams, r).teams, a.teams)).toBeLessThan(0.8)
  })
})

const entry = (id: string, position: Position = 'livre', playing = true): Entry => ({
  id, player_id: id, guest: false, name: `${id} Souza`, username: id, stars: 3, position, photo_version: 0, playing, phone: null })
const names = (p: string, n: number) => Array.from({ length: n }, (_, i) => `${p}${i}`)

describe('goleiros', () => {
  const base = (teams: string[][], keepers: string[] = []): Draw => ({
    id: 'd', teams, keepers, turn_order: [...teams.flat(), ...keepers], goal_turns: {}, stale: false })
  it('com 2 times: o goleiro fica e o outro time reveza', () => {
    const d = base([names('a', 6), names('b', 6)])
    const es = d.teams.flat().map((id) => entry(id, id === 'a3' ? 'goleiro' : 'livre'))
    expect(keepersFor(d, es, [0, 1])).toEqual([{ id: 'a3', from: 'fixo' }, { id: 'b0', from: 'time' }])
    d.goal_turns = { b0: 1 }
    expect(keepersFor(d, es, [0, 1])[1]!.id).toBe('b1')
  })
  it('com 3 times: fixos primeiro, depois quem está de fora', () => {
    const two = base([names('a', 6), names('b', 6), names('c', 6)], ['g1', 'g2'])
    const es = [...two.teams.flat(), 'g1', 'g2'].map((id) => entry(id))
    expect(keepersFor(two, es, [0, 1]).map((k) => k!.id)).toEqual(['g1', 'g2'])
    const one = base([names('a', 7), names('b', 6), names('c', 6)], ['g1'])
    expect(keepersFor(one, es, [0, 1]).map((k) => k!.from)).toEqual(['time', 'fixo'])
    expect(keepersFor(one, es, [1, 2])).toEqual([{ id: 'g1', from: 'fixo' }, { id: 'a0', from: 'fora' }])
    const none = base([names('a', 7), names('b', 7), names('c', 6)])
    expect(keepersFor(none, es, [2, 0]).map((k) => k!.from)).toEqual(['fora', 'time'])
  })
})

describe('WhatsApp', () => {
  it('lê lista numerada e ignora o cabeçalho', () => {
    expect(parseList(`*FUTEBOL SÁBADO 20h*\nLocal: Arena Sul\nCampo 3\n14 jogadores\n\n1- João Pedro ✅\n2 - Zé (goleiro)\n3. @reis10\n4) Dé\n05 Marquinhos\n6️⃣ Caio Lima\n7-\n8-`))
      .toEqual(['João Pedro', 'Zé', '@reis10', 'Dé', 'Marquinhos', 'Caio Lima'])
  })
  it('lê lista sem número e com vírgulas', () => {
    expect(parseList(`Lista do fut\nsábado 20h\nJoão\n• Pedro Lima\nGoleiros: Zé, Tom\nCampo 2\nJoão`)).toEqual(['João', 'Pedro Lima', 'Zé', 'Tom'])
    expect(parseList('Ana_b, Diana, Valoroso')).toEqual(['Ana_b', 'Diana', 'Valoroso'])
  })
  it('tira o remetente de mensagens copiadas', () => {
    expect(parseList('[26/12/2026 10:32] Lucas: João Silva\n[10:33, 26/12/2026] Bia: Pedro')).toEqual(['João Silva', 'Pedro'])
  })
  it('monta o texto com data, local, campo, total e times', () => {
    const ids = names('j', 13)
    const m: Match = {
      id: 'm', place: 'Arena Sul', field_number: '3', starts_at: '2027-01-09T23:00:00Z', duration_min: 90, three_teams: 'off',
      is_creator: true, creator_name: 'x', pin: '123456', pin_expires_at: '', total_cents: 0, pix_key: null, my_entry: null,
      entries: ids.map((id, i) => entry(id, i ? 'livre' : 'goleiro', i < 12)),
      draw: { id: 'd', teams: [ids.slice(0, 6), ids.slice(6, 12)], keepers: [], turn_order: ids, goal_turns: {}, stale: false },
    }
    const t = teamsText(m)
    for (const s of ['sábado, 09/01', '20h (1h30)', 'Arena Sul, Campo 3', '12 jogadores', '🔴 *Time Vermelho*\n• j0 Souza 🧤', '🔵 *Time Azul*', '⏳ *Na espera*\n• j12 Souza'])
      expect(t).toContain(s)
  })
})

describe('formatos', () => {
  it('dinheiro, telefone, data e nomes', () => {
    expect(['250', '250,5', '1.250,00', 'R$ 1.250', '12.50', '', 'x'].map(parseMoney)).toEqual([25000, 25050, 125000, 125000, 1250, 0, null])
    expect(phoneMask('+55 18 99999-1234')).toBe('(18) 99999-1234')
    expect(phoneMask('1833221234')).toBe('(18) 3322-1234')
    expect(toInput(fromInput('2027-01-09T22:30'))).toBe('2027-01-09T22:30')
    expect(when('2027-01-10T01:30:00Z')).toMatchObject({ weekday: 'sábado', day: '09', time: '22h30' })
    expect([...labels([{ id: '1', name: 'Caio Lima' }, { id: '2', name: 'Caio Reis' }, { id: '3', name: 'Ana Paz' }]).values()]).toEqual(['Caio L.', 'Caio R.', 'Ana'])
  })
  it('explica a lista em uma frase', () => {
    expect(explainList(11, 0)).toBe('Falta 1 pessoa para fechar 2 times.')
    expect(explainList(13, 12)).toBe('1 na espera. Falta 1 para 2 times de 7.')
    expect(explainList(19, 19)).toBe('3 times, um deles incompleto. Falta 1 para 20.')
  })
})

describe('data e hora do Brasil', () => {
  it('mostra de 00h a 23h, sempre em Brasília', () => {
    const times = ['2027-01-10T03:00:00Z', '2027-01-10T12:05:00Z', '2027-01-10T15:00:00Z', '2027-01-11T02:59:00Z'].map((x) => when(x))
    expect(times.map((x) => `${x.date} ${x.time}`)).toEqual(['10/01 00h', '10/01 09h05', '10/01 12h', '10/01 23h59'])
  })
  it('lê dia/mês/ano e recusa data que não existe', () => {
    expect(['0', '0201', '02012027', '02/01/2027'].map(dateMask)).toEqual(['0', '02/01', '02/01/2027', '02/01/2027'])
    expect(['02/01/2027', '02/01/27', '29/02/2028', '31/02/2027', '13/13/2027', '02/01'].map(parseDate))
      .toEqual(['2027-01-02', '2027-01-02', '2028-02-29', null, null, null])
  })
})

describe('resultados', () => {
  const round = (a: number, b: number, score_a: number, score_b: number, ended = true) =>
    ({ id: `${Math.random()}`, draw_id: 'd', a, b, score_a, score_b, ended, keepers: [], elapsed_ms: 60000, running_since: null })
  const none = { goals: null, assists: null, dribbles: null, passes: null, intercepts: null, steals: null, fixed: [] }
  const m = {
    rounds: [round(0, 1, 3, 1), round(0, 2, 1, 1), round(1, 2, 0, 2), round(0, 1, 9, 0, false)],
    lineups: { d: [['x'], ['y'], ['z']] },
    entries: ['x', 'y', 'z'].map((id) => ({ id, name: id })),
    stats: { x: { ...none, goals: 2, dribbles: 8 }, y: { ...none, goals: 2, dribbles: 5 } },
  } as unknown as Match
  it('soma saldo só das rodadas encerradas', () => {
    expect(standings(m).map((r) => [r.team, r.wins, r.draws, r.losses, balance(r)])).toEqual([
      [0, 1, 1, 0, '+2'], [2, 1, 1, 0, '+2'], [1, 0, 0, 2, '-4']])
  })
  it('mostra empatados e ignora o que ninguém preencheu', () => {
    expect(bests(m).map((b) => [b.id, b.value, b.who.map((e) => e.id)])).toEqual([['goals', 2, ['x', 'y']], ['dribbles', 8, ['x']]])
    expect([teamStat(m, ['x', 'y'], 'goals'), teamStat(m, ['x', 'y'], 'dribbles'), teamStat(m, ['z'], 'goals')]).toEqual([4, 6.5, null])
  })
  it('conta o tempo pelo relógio do servidor', () => {
    const r = { ...round(0, 1, 0, 0), running_since: '2027-01-01T00:00:00Z' }
    expect(elapsed(r, 5000, Date.parse('2027-01-01T00:00:30Z'))).toBe(95000)
    expect(clock(95000)).toBe('1:35')
  })
  it('as regras acompanham a configuração da partida', () => {
    expect(allRules(1, 10, 'Só uma.\n\n')).toEqual([expect.stringContaining('10 minutos ou 1 gol,'), expect.stringContaining('1 gol primeiro'), expect.any(String), 'Só uma.', expect.stringContaining('2 horas')])
  })
  it('o índice do PDF aponta para cada objeto', async () => {
    const pdf = new TextDecoder('latin1').decode(await makePdf([1, 2].map(() => ({ jpeg: new Uint8Array([255, 216, 0, 200]), width: 1, height: 1 }))).arrayBuffer())
    const start = Number(pdf.match(/startxref\n(\d+)/)![1])
    expect(pdf.slice(start, start + 4)).toBe('xref')
    const at = [...pdf.slice(start).matchAll(/(\d{10}) 00000 n/g)].map((x) => Number(x[1]))
    expect(at).toHaveLength(8)
    at.forEach((o, i) => expect(pdf.slice(o).startsWith(`${i + 1} 0 obj`)).toBe(true))
  })
})
