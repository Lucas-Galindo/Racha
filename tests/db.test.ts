import { PGlite } from '@electric-sql/pglite'
import { beforeAll, describe, expect, it } from 'vitest'
import init from '../supabase/migrations/0001_init.sql?raw'
import levels from '../supabase/migrations/0002_nivel_do_organizador.sql?raw'
import begin from '../supabase/migrations/0004_comecar_e_finalizar.sql?raw'
import live from '../supabase/migrations/0003_jogo_ao_vivo.sql?raw'
import { call, setup, SUPABASE_STUB, upgrade } from '../src/lib/pg'
import type { Match, MatchSummary, PlayerStats } from '../src/lib/types'

let db: PGlite
const users: string[] = []
const iso = (h: number) => new Date(Date.now() + h * 3600e3).toISOString()

async function signup(i: number, extra: Record<string, unknown> = {}) {
  const meta = {
    full_name: `Jogador ${'abcdefghijklmnopqrstuvwxyz'[i]}ino Teste`, username: `jogador_${i}`,
    phone: `(18) 99${String(i).padStart(3, '0')}-0000`, stars: (i % 5) + 1, position: 'livre', ...extra,
  }
  const r = await db.query<{ id: string }>(
    'insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id', [`${i}@x.invalid`, meta])
  return r.rows[0].id
}

async function newMatch(owner = users[0], h = 48) {
  const id = await call<string>(db, owner, 'create_match', {
    p_place: 'Arena', p_field: '3', p_starts_at: iso(h), p_duration: 60, p_total_cents: 25000, p_pix: 'chave',
  })
  return { id, m: await call<Match>(db, owner, 'get_match', { p_match: id }) }
}
const get = (id: string, u = users[0]) => call<Match>(db, u, 'get_match', { p_match: id })
async function join(id: string, pin: string, from: number, to: number) {
  for (const u of users.slice(from, to)) {
    await call(db, u, 'enter_pin', { p_pin: pin })
    await call(db, u, 'join_match', { p_match: id })
  }
}
const playing = (m: Match) => m.entries.filter((e) => e.playing).length

beforeAll(async () => {
  db = new PGlite()
  await setup(db)
  for (let i = 0; i < 23; i++) users.push(await signup(i))
})

describe('cadastro', () => {
  it('não deixa conta sem perfil quando os dados são inválidos', async () => {
    await expect(signup(30, { username: 'Não Vale' })).rejects.toThrow()
    await expect(signup(31, { stars: 9 })).rejects.toThrow()
    await expect(signup(32, { phone: '5518990000000' })).rejects.toThrow() // mesmo telefone do jogador 0
    const r = await db.query<{ n: number }>('select count(*)::int n from auth.users')
    expect(r.rows[0].n).toBe(23)
  })
  it('acha a conta por usuário, telefone ou e-mail, só no servidor', async () => {
    for (const p_identifier of ['jogador_1', '@Jogador_1', '+55 (18) 99001-0000'])
      expect(await call(db, null, 'resolve_login', { p_identifier }, 'service_role')).toMatchObject({ email: '1@x.invalid' })
    await expect(call(db, null, 'resolve_login', { p_identifier: 'jogador_1' })).rejects.toThrow(/permission denied/)
    await expect(call(db, users[0], 'resolve_login', { p_identifier: 'jogador_1' })).rejects.toThrow(/permission denied/)
  })
  it('trava o login depois de 10 tentativas', async () => {
    let r: { blocked: boolean } = { blocked: false }
    for (let i = 0; i < 11; i++) r = await call(db, null, 'resolve_login', { p_identifier: 'alvo' }, 'service_role')
    expect(r.blocked).toBe(true)
  })
})

describe('acesso', () => {
  it('ninguém lê as tabelas direto', async () => {
    for (const role of ['anon', 'authenticated'])
      await expect(db.transaction(async (tx) => {
        await tx.exec(`set local role ${role}`)
        await tx.query('select * from app.contacts')
      })).rejects.toThrow(/permission denied/)
    await expect(call(db, null, 'my_matches')).rejects.toThrow(/permission denied/)
  })
  it('exige PIN e esconde telefone, PIN e valor de quem não organiza', async () => {
    const { id, m } = await newMatch()
    await expect(get(id, users[1])).rejects.toThrow(/PIN/)
    await expect(call(db, users[1], 'join_match', { p_match: id })).rejects.toThrow(/PIN/)
    await join(id, m.pin!, 1, 2)
    const seen = await get(id, users[1])
    expect(seen).toMatchObject({ pin: null, total_cents: null, pix_key: null, is_creator: false })
    expect(seen.entries[0].phone).toBeNull()
    expect((await get(id)).entries[0].phone).toBe('18990010000')
  })
  it('só quem criou mexe na partida', async () => {
    const { id, m } = await newMatch()
    await join(id, m.pin!, 1, 3)
    const e = (await get(id)).entries[1].id
    const u = users[1]
    await expect(call(db, u, 'remove_entry', { p_match: id, p_entry: e })).rejects.toThrow(/organiza/)
    await expect(call(db, u, 'add_entries', { p_match: id, p_people: [] })).rejects.toThrow(/organiza/)
    await expect(call(db, u, 'save_draw', { p_match: id, p_teams: [], p_keepers: [], p_order: [] })).rejects.toThrow(/organiza/)
    await expect(call(db, u, 'choose_three', { p_match: id, p_keep: true })).rejects.toThrow(/organiza/)
  })
  it('trava o PIN depois de 10 erros', async () => {
    let r: { blocked: boolean } = { blocked: false }
    for (let i = 0; i < 11; i++) r = await call(db, users[22], 'enter_pin', { p_pin: 'abc' })
    expect(r.blocked).toBe(true)
  })
  it('o PIN vale até o fim do dia seguinte ao jogo', async () => {
    const q = (s: string) => db.query<{ t: Date }>('select app.pin_expires($1) t', [s]).then((r) => new Date(r.rows[0].t).toISOString())
    expect(await q('2027-01-09T20:00:00-03:00')).toBe('2027-01-11T03:00:00.000Z')
    expect(await q('2027-01-09T23:30:00-03:00')).toBe('2027-01-11T03:00:00.000Z')
    const { id, m } = await newMatch()
    await db.query('update app.matches set starts_at = $1 where id = $2', [iso(-24 * 4), id])
    expect(await call(db, users[5], 'enter_pin', { p_pin: m.pin })).toMatchObject({ match_id: null })
  })
})

describe('vagas e espera', () => {
  it('segue 12, 14 e 20', async () => {
    const r = await db.query<{ n: number; p: number }>(`select n, app.playing_count(n, 'off') p from generate_series(0, 23) n`)
    const got = Object.fromEntries(r.rows.map((x) => [x.n, x.p]))
    expect([got[0], got[11], got[12], got[13], got[14], got[15], got[19], got[20], got[23]]).toEqual([0, 0, 12, 12, 14, 14, 14, 20, 20])
  })
  it('puxa da espera por ordem de chegada e pergunta quando os 20 caem', async () => {
    const { id, m } = await newMatch()
    await join(id, m.pin!, 0, 13)
    let x = await get(id)
    expect(playing(x)).toBe(12)
    expect(x.entries[12].playing).toBe(false)
    await join(id, m.pin!, 13, 14)
    expect(playing(await get(id))).toBe(14)
    await join(id, m.pin!, 14, 21)
    expect(playing(await get(id))).toBe(20)
    // Com 21, uma saída só puxa quem esperava.
    await call(db, users[3], 'leave_match', { p_match: id })
    x = await get(id)
    expect([playing(x), x.three_teams]).toEqual([20, 'full'])
    await call(db, users[4], 'leave_match', { p_match: id })
    x = await get(id)
    expect([playing(x), x.three_teams]).toEqual([19, 'ask'])
    await call(db, users[0], 'choose_three', { p_match: id, p_keep: true })
    expect(playing(await get(id))).toBe(19)
    await call(db, users[0], 'choose_three', { p_match: id, p_keep: false })
    x = await get(id)
    expect([playing(x), x.three_teams]).toEqual([14, 'off'])
    // Quem saiu e voltou vai para o fim da fila.
    await call(db, users[3], 'join_match', { p_match: id })
    x = await get(id)
    expect(x.entries.at(-1)!.player_id).toBe(users[3])
    expect(playing(x)).toBe(20)
  })
  it('não deixa sair nem mudar o valor depois do início', async () => {
    const { id, m } = await newMatch()
    await join(id, m.pin!, 0, 2)
    const edit = (total: number, at: string) => call(db, users[0], 'update_match', {
      p_match: id, p_place: 'Arena', p_field: '3', p_starts_at: at, p_duration: 60, p_total_cents: total, p_pix: '' })
    await edit(30000, m.starts_at)
    expect((await get(id)).total_cents).toBe(30000)
    await db.query('update app.matches set starts_at = $1 where id = $2', [iso(-0.5), id])
    await expect(edit(1, (await get(id)).starts_at)).rejects.toThrow(/valor/)
    await expect(call(db, users[1], 'leave_match', { p_match: id })).rejects.toThrow(/começou/)
  })
})

describe('lista colada', () => {
  it('acha por nome completo, usuário, parte do nome e sem acento', async () => {
    await signup(24, { full_name: 'José da Silva', username: 'zesilva' })
    await signup(25, { full_name: 'José Antônio Reis', username: 'reis10' })
    const r = await call<{ candidates: { username: string; exact: boolean }[] }[]>(db, users[0], 'match_names',
      { p_names: ['jose', 'JOSÉ SILVA', '@reis10', 'Jose da silva', 'Ninguém'] })
    expect(r.map((x) => x.candidates.map((c) => c.username))).toEqual([['reis10', 'zesilva'], ['zesilva'], ['reis10'], ['zesilva'], []])
    expect(r.map((x) => x.candidates.filter((c) => c.exact).length)).toEqual([0, 0, 1, 1, 0])
  })
})

describe('sorteio', () => {
  it('só aceita exatamente quem está jogando e caduca quando a lista muda', async () => {
    const { id, m } = await newMatch()
    await join(id, m.pin!, 0, 12)
    await call(db, users[0], 'add_entries', { p_match: id, p_people: [{ name: 'Primo do Zé', stars: 3, position: 'goleiro' }] })
    let x = await get(id)
    const ids = x.entries.map((e) => e.id)
    const save = (teams: string[][]) => call(db, users[0], 'save_draw', { p_match: id, p_teams: teams, p_keepers: [], p_order: ids })
    await expect(save([ids.slice(0, 6), ids.slice(7, 13)])).rejects.toThrow(/lista mudou/)
    await expect(save([ids.slice(0, 12), []])).resolves.toBeTruthy()
    await save([ids.slice(0, 6), ids.slice(6, 12)])
    await call(db, users[0], 'swap_players', { p_match: id, p_a: ids[0], p_b: ids[6] })
    await call(db, users[0], 'add_goal_turn', { p_match: id, p_entry: ids[0] })
    x = await get(id)
    expect(x.draw!.teams[0][0]).toBe(ids[6])
    expect(x.draw!.teams[1][0]).toBe(ids[0])
    expect(x.draw!.goal_turns).toEqual({ [ids[0]]: 1 })
    expect(x.draw!.stale).toBe(false)
    await call(db, users[1], 'leave_match', { p_match: id })
    expect((await get(id)).draw!.stale).toBe(true)
  })
})

describe('minhas partidas', () => {
  it('lista só o que a pessoa pode ver', async () => {
    const outsider = await signup(26)
    expect(await call<MatchSummary[]>(db, outsider, 'my_matches')).toEqual([])
    const mine = await call<MatchSummary[]>(db, users[0], 'my_matches')
    expect(mine.length).toBeGreaterThan(3)
    expect(mine.every((x) => x.is_creator)).toBe(true)
  })
})

it('segura cadastro em massa do mesmo endereço', async () => {
  const ok: boolean[] = []
  for (let i = 0; i < 21; i++) ok.push(await call(db, null, 'signup_allowed', { p_ip: '10.0.0.1' }, 'service_role'))
  expect([ok[19], ok[20]]).toEqual([true, false])
})

describe('nível dado por quem organiza', () => {
  const rate = (match: string, entry: string, stars: number, u = users[0]) => call(db, u, 'set_level', { p_match: match, p_entry: entry, p_stars: stars })
  const of = (m: Match, u: string) => m.entries.find((e) => e.player_id === u)!

  it('vale na partida, fica de sugestão e não muda o cadastro nem outros organizadores', async () => {
    const [a, booked] = [await newMatch(), await newMatch()]
    await join(a.id, a.m.pin!, 1, 5)
    await join(booked.id, booked.m.pin!, 1, 5)
    expect(of(await get(a.id), users[4]).stars).toBe(5)
    await rate(a.id, of(await get(a.id), users[4]).id, 3)
    expect(of(await get(a.id), users[4])).toMatchObject({ stars: 3, self_stars: 5 })
    expect(of(await get(booked.id), users[4]).stars).toBe(3) // já marcada e ainda sem nota
    const next = await newMatch()
    await join(next.id, next.m.pin!, 4, 5)
    expect(of(await get(next.id), users[4]).stars).toBe(3)
    await rate(next.id, of(await get(next.id), users[4]).id, 2)
    expect(of(await get(a.id), users[4]).stars).toBe(3) // nota já dada em outra partida não muda
    expect((await call<{ stars: number }>(db, users[4], 'me')).stars).toBe(5)
    const other = await newMatch(users[1])
    await join(other.id, other.m.pin!, 4, 5)
    expect(of(await get(other.id, users[1]), users[4]).stars).toBe(5)
    const found = async (u: string) => (await call<{ candidates: { stars: number }[] }[]>(db, u, 'match_names', { p_names: ['jogador_4'] }))[0].candidates[0].stars
    expect([await found(users[0]), await found(users[1])]).toEqual([2, 5])
  })
  it('jogador não vê nem muda nível', async () => {
    const { id, m } = await newMatch()
    await join(id, m.pin!, 1, 3)
    await call(db, users[0], 'add_entries', { p_match: id, p_people: [{ name: 'Convidado', stars: 4, position: 'livre' }] })
    const seen = await get(id, users[1])
    expect(seen.entries.map((e) => [e.stars, e.self_stars])).toEqual([[null, null], [null, null], [null, null]])
    await expect(rate(id, seen.entries[0].id, 1, users[1])).rejects.toThrow(/organiza/)
    await expect(rate(id, seen.entries[0].id, 6)).rejects.toThrow(/check/)
    await rate(id, seen.entries[2].id, 1)
    expect((await get(id)).entries[2].stars).toBe(1)
  })
  it('as migrações novas preservam um banco que já está em uso', async () => {
    const old = new PGlite()
    await old.exec(SUPABASE_STUB)
    await old.exec(init)
    const u = (await old.query<{ id: string }>('insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id',
      ['a@x.invalid', { full_name: 'Ana Teste', username: 'ana', phone: '18990001111', stars: 4, position: 'meio' }])).rows[0].id
    const id = await call<string>(old, u, 'create_match', { p_place: 'Arena', p_field: '', p_starts_at: iso(48), p_duration: 60, p_total_cents: 0, p_pix: '' })
    await call(old, u, 'join_match', { p_match: id })
    const before = await call<Match>(old, u, 'get_match', { p_match: id })
    expect(before.entries[0].self_stars).toBeUndefined() // o site novo usa isto para esconder o ajuste
    await upgrade(old)
    await upgrade(old)
    const after = await call<Match>(old, u, 'get_match', { p_match: id })
    expect(after.entries).toEqual([{ ...before.entries[0], self_stars: 4, level: 4, auto: 4, manual: false }])
    await expect(call(old, null, 'set_level', { p_match: id, p_entry: after.entries[0].id, p_stars: 1 })).rejects.toThrow(/permission denied/)
  })
})

describe('jogo ao vivo', () => {
  /** Partida com `n` pessoas, times na ordem da lista e início em `h` horas. */
  async function game(n: number, h = 0.5, owner = users[0], begin = true) {
    const { id, m } = await newMatch(owner, h)
    await join(id, m.pin!, 0, n)
    const e = (await get(id, owner)).entries.map((x) => x.id)
    const size = n === 20 ? 6 : n / 2
    const teams = n === 20 ? [e.slice(0, 6), e.slice(6, 12), e.slice(12, 18)] : [e.slice(0, size), e.slice(size)]
    await call(db, owner, 'save_draw', { p_match: id, p_teams: teams, p_keepers: n === 20 ? e.slice(18) : [], p_order: e })
    if (begin) await call(db, owner, 'start_match', { p_match: id, p_start: true })
    return { id, e }
  }
  const start = (id: string, a = 0, b = 1, u = users[0]) => call(db, u, 'start_round', { p_match: id, p_a: a, p_b: b, p_keepers: [], p_turns: [] })
  const goal = (id: string, r: string, a: number, b: number, u = users[0]) => call(db, u, 'add_goal', { p_match: id, p_round: r, p_a: a, p_b: b })
  const clock = (id: string, p_action: string) => call(db, users[0], 'round_clock', { p_match: id, p_action })
  const past = (id: string, h: number) => db.query('update app.matches set starts_at = $1, started_at = $1 where id = $2', [iso(-h), id])

  it('acaba no limite de gols, pausa, desfaz e guarda os times de cada rodada', async () => {
    const { id, e } = await game(20)
    await call(db, users[0], 'start_round', { p_match: id, p_a: 0, p_b: 1, p_keepers: [e[18], e[12]], p_turns: [e[12]] })
    await expect(start(id)).rejects.toThrow(/Encerre/)
    let x = await get(id)
    expect(x.draw!.goal_turns).toEqual({ [e[12]]: 1 })
    const r = x.rounds![0]
    await expect(call(db, users[1], 'leave_match', { p_match: id, p_late: true })).rejects.toThrow(/começou/)
    await expect(goal(id, r.id, 1, 0, users[1])).rejects.toThrow(/organiza/)
    await call(db, users[0], 'set_rules', { p_match: id, p_goals: 2, p_minutes: 7, p_rules: ' ' })
    await goal(id, r.id, 1, 0)
    await clock(id, 'pause')
    expect((await get(id)).rounds![0]).toMatchObject({ running_since: null, ended: false })
    await clock(id, 'resume')
    await goal(id, r.id, 1, 0)
    expect((await get(id)).rounds![0]).toMatchObject({ score_a: 2, score_b: 0, ended: true, running_since: null })
    await clock(id, 'reopen')
    await goal(id, r.id, -1, 0)
    expect((await get(id)).rounds![0]).toMatchObject({ score_a: 1, ended: false })
    await expect(call(db, users[0], 'swap_players', { p_match: id, p_a: e[0], p_b: e[6] })).rejects.toThrow(/Espere/)
    await clock(id, 'end')
    await call(db, users[0], 'swap_players', { p_match: id, p_a: e[0], p_b: e[6] })
    x = await get(id)
    expect(x.lineups![r.draw_id][0]).toContain(e[0])
    expect(x.draw!.teams[0]).toContain(e[6])
    await expect(call(db, users[0], 'remove_entry', { p_match: id, p_entry: e[0] })).rejects.toThrow(/rodada/)
    expect((await call<{ rounds: unknown[] }>(db, users[1], 'live', { p_match: id })).rounds).toHaveLength(1)
    await expect(call(db, users[21], 'live', { p_match: id })).rejects.toThrow(/PIN/)
    await call(db, users[0], 'finish_match', { p_match: id, p_done: true })
    await expect(start(id)).rejects.toThrow(/encerrado/)
    await expect(call(db, users[20], 'enter_pin', { p_pin: x.pin }).then(() => call(db, users[20], 'join_match', { p_match: id }))).rejects.toThrow(/terminou/)
  })

  it('só começa pelo botão, em qualquer horário, e dá para desfazer', async () => {
    const { id, e } = await game(12, 30, users[0], false)
    const begin = (p_start: boolean, u = users[0]) => call(db, u, 'start_match', { p_match: id, p_start })
    await expect(start(id)).rejects.toThrow(/Começar partida/)
    await expect(call(db, users[0], 'finish_match', { p_match: id, p_done: true })).rejects.toThrow(/Começar partida/)
    await expect(begin(true, users[1])).rejects.toThrow(/organiza/)
    await call(db, users[0], 'set_co_host', { p_match: id, p_player: users[1] })
    await begin(true, users[1])
    expect((await get(id, users[2])).started_at).toBeTruthy()
    await expect(call(db, users[2], 'leave_match', { p_match: id })).rejects.toThrow(/começou/)
    await begin(false)
    expect((await get(id)).started_at).toBeNull()
    await begin(true)
    await start(id)
    await expect(begin(false)).rejects.toThrow(/rodada/)
    // Atrasou: passou do horário previsto, mas só acaba ao finalizar.
    await db.query('update app.matches set starts_at = $1, started_at = $2 where id = $3', [iso(-1.5), iso(-0.5), id])
    expect((await get(id)).over).toBe(false)
    await expect(call(db, users[2], 'save_stats', { p_match: id, p_entry: e[2], p_stats: { passes: 5 } })).rejects.toThrow(/fim do jogo/)
    await call(db, users[1], 'finish_match', { p_match: id, p_done: true })
    expect((await get(id)).over).toBe(true)
    await call(db, users[1], 'finish_match', { p_match: id, p_done: false })
    expect((await get(id)).over).toBe(false)
    await past(id, 5) // ninguém finalizou: fecha sozinha
    expect((await get(id)).over).toBe(true)
    const undrawn = await newMatch()
    await expect(call(db, users[0], 'start_match', { p_match: undrawn.id, p_start: true })).rejects.toThrow(/Sorteie/)
  })
  it('deixa lançar e apagar rodada depois', async () => {
    const { id } = await game(12, 5)
    await past(id, 3)
    await call(db, users[0], 'add_round', { p_match: id, p_a: 0, p_b: 1, p_score_a: 1, p_score_b: 2 })
    const r = (await get(id)).rounds!
    expect(r).toMatchObject([{ score_a: 1, score_b: 2, ended: true }])
    await expect(call(db, users[0], 'add_round', { p_match: id, p_a: 0, p_b: 2, p_score_a: 1, p_score_b: 2 })).rejects.toThrow(/Sorteie/)
    await call(db, users[0], 'delete_round', { p_match: id, p_round: r[0].id })
    expect((await get(id)).rounds).toEqual([])
  })

  it('cada um preenche o seu, e a correção de quem organiza vale mais', async () => {
    const { id, e } = await game(12, 0.5, users[0], false)
    const save = (u: string, entry: string, p_stats: object) => call(db, u, 'save_stats', { p_match: id, p_entry: entry, p_stats })
    await expect(save(users[1], e[1], { goals: 1 })).rejects.toThrow(/começar/)
    await call(db, users[0], 'start_match', { p_match: id, p_start: true })
    await start(id)
    await save(users[1], e[1], { goals: 9 })
    await expect(save(users[1], e[1], { dribbles: 7 })).rejects.toThrow(/fim do jogo/)
    await expect(save(users[1], e[2], { goals: 1 })).rejects.toThrow(/seus/)
    await call(db, users[0], 'finish_match', { p_match: id, p_done: true })
    await save(users[1], e[1], { dribbles: 7, assists: 2 })
    await expect(save(users[1], e[1], { dribbles: 11 })).rejects.toThrow(/check/)
    await save(users[0], e[1], { goals: 2 })
    await save(users[1], e[1], { goals: 9 })
    expect((await get(id, users[2])).stats![e[1]]).toMatchObject({ goals: 2, assists: 2, dribbles: 7, passes: null, fixed: ['goals'] })
    await save(users[0], e[1], { goals: null })
    expect((await get(id)).stats![e[1]]).toMatchObject({ goals: 9, fixed: [] })
    await past(id, 72)
    await expect(save(users[1], e[1], { goals: 3 })).rejects.toThrow(/prazo/)
    await save(users[0], e[1], { goals: 3 })
  })

  it('o nível cai aos poucos com derrotas, sobe com vitórias e respeita o ajuste', async () => {
    const boss = await signup(40)
    const level = async (id: string, u: string) => (await get(id, boss)).entries.find((x) => x.player_id === u)!
    const next = await newMatch(boss, 50)
    await join(next.id, next.m.pin!, 0, 12)
    const before = [await level(next.id, users[1]), await level(next.id, users[7])] // 2 e 3 estrelas no cadastro
    expect(before.map((x) => x.self_stars)).toEqual([2, 3])
    for (let i = 0; i < 4; i++) {
      const { id } = await game(12, 0.5, boss)
      for (let k = 0; k < 3; k++)
        await call(db, boss, 'add_round', { p_match: id, p_a: 0, p_b: 1, p_score_a: 2, p_score_b: 0 })
      await past(id, 300 - i * 24)
    }
    const [won, lost] = [await level(next.id, users[1]), await level(next.id, users[7])]
    expect(won.auto! - before[0].auto!).toBeCloseTo(0.96, 1)
    expect(lost.auto! - before[1].auto!).toBeCloseTo(-0.96, 1)
    expect(lost).toMatchObject({ stars: Math.round(lost.level!), self_stars: 3, manual: false })
    await call(db, boss, 'set_level', { p_match: next.id, p_entry: lost.id, p_stars: 5 })
    expect(await level(next.id, users[7])).toMatchObject({ level: 5, manual: true, auto: 5 })
    await call(db, boss, 'set_level', { p_match: next.id, p_entry: lost.id, p_stars: null })
    expect(await level(next.id, users[7])).toMatchObject({ level: lost.level, manual: false })
    expect((await get(next.id, users[1])).entries.every((x) => x.level === null && x.auto === null && x.manual === null)).toBe(true)
  })
})

describe('gancho', () => {
  const leave = (id: string, u: string, late = false) => call(db, u, 'leave_match', late ? { p_match: id, p_late: true } : { p_match: id })
  it('suspende só quem tinha vaga e saiu a menos de 2 horas, por um jogo do mesmo organizador', async () => {
    const boss = await signup(41)
    const soon = await newMatch(boss, 1.5)
    const one = await newMatch(boss, 30)
    const two = await newMatch(boss, 60)
    const elsewhere = await newMatch(users[0], 30)
    await join(soon.id, soon.m.pin!, 1, 14) // 13 na lista: o último espera
    await call(db, boss, 'add_entries', { p_match: one.id, p_people: [{ player_id: users[2] }] })
    await leave(soon.id, users[13])
    expect((await get(soon.id, boss)).suspensions).toEqual([])
    await expect(leave(soon.id, users[2])).rejects.toThrow(/gancho/)
    await leave(soon.id, users[2], true)
    expect((await get(soon.id, boss)).suspensions).toMatchObject([{ player_id: users[2], here: false }])
    const seen = await get(one.id, boss)
    expect(seen.entries).toEqual([]) // perdeu o lugar que já tinha
    expect(seen.suspensions).toMatchObject([{ player_id: users[2], here: true }])
    expect((await get(one.id, users[2])).entries).toEqual([]) // ainda abre, sem pedir o PIN
    await expect(join(one.id, one.m.pin!, 2, 3)).rejects.toThrow(/gancho/)
    expect(await get(one.id, users[2])).toMatchObject({ suspended: true, suspensions: null })
    await expect(call(db, boss, 'add_entries', { p_match: one.id, p_people: [{ player_id: users[2] }] })).rejects.toThrow(/gancho/)
    await join(two.id, two.m.pin!, 2, 3)
    await join(elsewhere.id, elsewhere.m.pin!, 2, 3)
    await expect(call(db, users[2], 'forgive', { p_suspension: seen.suspensions![0].id })).rejects.toThrow(/perdoar/)
    await call(db, boss, 'forgive', { p_suspension: seen.suspensions![0].id })
    await join(one.id, one.m.pin!, 2, 3)
  })
  it('com mais de 2 horas a saída é livre', async () => {
    const { id, m } = await newMatch(users[0], 2.5)
    await join(id, m.pin!, 0, 12)
    await leave(id, users[1])
    expect((await get(id)).suspensions).toEqual([])
  })
})

describe('segundo anfitrião e cancelamento', () => {
  it('o promovido organiza, mas não escolhe anfitrião', async () => {
    const { id, m } = await newMatch()
    await join(id, m.pin!, 1, 4)
    const co = (u: string, p: string | null) => call(db, u, 'set_co_host', { p_match: id, p_player: p })
    await expect(co(users[1], users[1])).rejects.toThrow(/organiza/)
    await expect(co(users[0], users[9])).rejects.toThrow(/lista/)
    await co(users[0], users[1])
    const seen = await get(id, users[1])
    expect(seen).toMatchObject({ is_creator: true, is_owner: false, pin: m.pin, co_id: users[1] })
    expect(seen.entries[1].phone).toBeTruthy()
    await call(db, users[1], 'set_level', { p_match: id, p_entry: seen.entries[1].id, p_stars: 1 })
    expect((await get(id)).entries[1].stars).toBe(1)
    await expect(co(users[1], users[2])).rejects.toThrow(/criou/)
    await co(users[0], null)
    expect(await get(id, users[1])).toMatchObject({ is_creator: false, pin: null })
    await expect(call(db, users[1], 'remove_entry', { p_match: id, p_entry: seen.entries[2].id })).rejects.toThrow(/organiza/)
  })
  it('cancelar fecha lista e PIN, some com o gancho e dá para voltar atrás', async () => {
    const boss = await signup(42)
    const a = await newMatch(boss, 1.5)
    const b = await newMatch(boss, 30)
    await join(a.id, a.m.pin!, 1, 13)
    await call(db, users[1], 'leave_match', { p_match: a.id, p_late: true })
    await expect(join(b.id, b.m.pin!, 1, 2)).rejects.toThrow(/gancho/)
    const cancel = (u: string, p_cancel: boolean) => call(db, u, 'cancel_match', { p_match: a.id, p_cancel })
    await expect(cancel(users[2], true)).rejects.toThrow(/organiza/)
    await cancel(boss, true)
    expect(await get(a.id, users[2])).toMatchObject({ cancelled: true, over: false })
    expect((await call<MatchSummary[]>(db, users[2], 'my_matches')).find((x) => x.id === a.id)!.cancelled).toBe(true)
    expect(await call(db, users[15], 'enter_pin', { p_pin: a.m.pin })).toMatchObject({ match_id: null })
    await expect(call(db, users[1], 'join_match', { p_match: a.id })).rejects.toThrow(/cancelada/)
    await expect(call(db, users[2], 'leave_match', { p_match: a.id })).rejects.toThrow(/cancelada/)
    await expect(call(db, boss, 'add_entries', { p_match: a.id, p_people: [] })).rejects.toThrow(/cancelada/)
    await join(b.id, b.m.pin!, 1, 2) // sem gancho de jogo cancelado
    await cancel(boss, false)
    expect((await get(a.id, users[2])).cancelled).toBe(false)
  })
})

it('a migração 0004 não deixa presa uma partida que já tinha rodadas', async () => {
  const old = new PGlite()
  await old.exec(SUPABASE_STUB)
  for (const sql of [init, levels]) await old.exec(sql)
  await expect(old.exec(begin)).rejects.toThrow(/0003/)
  await old.exec('rollback')
  await old.exec(live)
  const u = (await old.query<{ id: string }>('insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id',
    ['a@x.invalid', { full_name: 'Ana Teste', username: 'ana', phone: '18990001111', stars: 4, position: 'meio' }])).rows[0].id
  const make = async (h: number) => {
    const id = await call<string>(old, u, 'create_match', { p_place: 'Arena', p_field: '', p_starts_at: iso(h), p_duration: 60, p_total_cents: 0, p_pix: '' })
    await call(old, u, 'add_entries', { p_match: id, p_people: Array.from({ length: 12 }, (_, i) => ({ name: `Convidado ${i}`, stars: 3, position: 'livre' })) })
    const e = (await call<Match>(old, u, 'get_match', { p_match: id })).entries.map((x) => x.id)
    await call(old, u, 'save_draw', { p_match: id, p_teams: [e.slice(0, 6), e.slice(6)], p_keepers: [], p_order: e })
    return id
  }
  const [going, future] = [await make(0.5), await make(48)]
  await call(old, u, 'start_round', { p_match: going, p_a: 0, p_b: 1, p_keepers: [], p_turns: [] })
  const read = (id: string) => call<Match>(old, u, 'get_match', { p_match: id })
  const before = await read(going)
  expect(before.started_at).toBeUndefined() // o site usa isto para saber qual regra vale
  await upgrade(old)
  await upgrade(old)
  const after = await read(going)
  expect(after.started_at).toBeTruthy()
  expect(after).toMatchObject({ ...before, now: after.now, started_at: after.started_at })
  expect((await read(future)).started_at).toBeNull()
  await call(old, u, 'finish_match', { p_match: going, p_done: true })
  expect((await read(going)).over).toBe(true)
  await expect(call(old, null, 'get_match', { p_match: going })).rejects.toThrow(/permission denied/)
})

describe('pagamentos', () => {
  const PNG = 'data:image/png;base64,iVBORw0KGgo='
  const paying = async (n = 13, h = 48) => {
    const id = await call<string>(db, users[0], 'create_match', { p_place: 'Arena', p_field: '', p_starts_at: iso(h), p_duration: 60, p_total_cents: 25000, p_pix: 'chave@teste.invalid' })
    await call(db, users[0], 'add_entries', { p_match: id, p_people: users.slice(0, n).map((player_id) => ({ player_id })) })
    return { id, e: (await get(id)).entries.map((x) => x.id) }
  }
  const settle = (id: string, p_entry: string, p_action: string, u = users[0]) => call(db, u, 'settle', { p_match: id, p_entry, p_action })

  it('divide só entre quem joga e só aparece depois de liberar', async () => {
    const { id } = await paying()
    expect((await get(id)).share_now).toBe(2084) // 250,00 por 12, arredondado para cima
    const before = await get(id, users[1])
    expect([before.share_cents, before.share_now, before.pix_key, before.payments, before.total_cents]).toEqual([null, null, null, null, null])
    await expect(call(db, users[1], 'pay', { p_match: id })).rejects.toThrow(/liberado/)
    await expect(call(db, users[1], 'set_share', { p_match: id, p_on: true })).rejects.toThrow(/organiza/)
    await call(db, users[0], 'set_share', { p_match: id, p_on: true })
    const after = await get(id, users[1])
    expect([after.share_cents, after.pix_key, after.payments, after.total_cents]).toEqual([2084, 'chave@teste.invalid', null, null])
    await expect(call(db, users[12], 'pay', { p_match: id })).rejects.toThrow(/vai jogar/)
    const owes = async (u: string) => (await call<{ id: string; owes: boolean }[]>(db, u, 'my_matches')).find((m) => m.id === id)?.owes
    expect([await owes(users[0]), await owes(users[1]), await owes(users[12])]).toEqual([false, true, false])
    await call(db, users[1], 'pay', { p_match: id })
    expect(await owes(users[1])).toBe(false)
  })

  it('confere, recusa, reenvia e desfaz, e só quem organiza abre o comprovante', async () => {
    const { id, e } = await paying()
    await call(db, users[0], 'set_share', { p_match: id, p_on: true })
    await expect(call(db, users[1], 'pay', { p_match: id, p_proof: 'data:text/html;base64,PGI+' })).rejects.toThrow()
    await call(db, users[1], 'pay', { p_match: id, p_proof: PNG })
    const p = (await get(id)).payments![0]
    expect(p).toMatchObject({ status: 'sent', proof: true, amount_cents: 2084 })
    expect(await call(db, users[0], 'get_proof', { p_match: id, p_payment: p.id })).toBe(PNG)
    for (const u of [users[1], users[2]]) await expect(call(db, u, 'get_proof', { p_match: id, p_payment: p.id })).rejects.toThrow(/organiza/)
    const other = await call<string>(db, users[2], 'create_match', { p_place: 'Outra', p_field: '', p_starts_at: iso(48), p_duration: 60, p_total_cents: 0, p_pix: '' })
    expect(await call(db, users[2], 'get_proof', { p_match: other, p_payment: p.id })).toBeNull()
    await expect(settle(id, e[1], 'confirm', users[1])).rejects.toThrow(/organiza/)
    await settle(id, e[1], 'refuse')
    expect((await get(id, users[1])).my_payment).toMatchObject({ status: 'refused' })
    await call(db, users[1], 'pay', { p_match: id })
    expect((await get(id)).payments![0]).toMatchObject({ status: 'sent', proof: false })
    await settle(id, e[1], 'confirm')
    expect((await get(id, users[2])).paid).toBe(1)
    await expect(call(db, users[1], 'pay', { p_match: id })).rejects.toThrow(/confirmado/)
    await call(db, users[1], 'unpay', { p_match: id }) // confirmado não some
    expect((await get(id)).paid).toBe(1)
    await settle(id, e[1], 'undo')
    expect((await get(id, users[1])).my_payment).toMatchObject({ status: 'sent' })
    await call(db, users[1], 'unpay', { p_match: id })
    await settle(id, e[2], 'confirm') // dinheiro na mão
    await settle(id, e[2], 'undo')
    expect((await get(id)).payments).toEqual([])
    await call(db, users[0], 'set_share', { p_match: id, p_on: false })
    expect((await get(id)).share_cents).toBeNull()
  })

  it('guarda o pagamento de quem sai, religa se voltar e recalcula só quando pedem', async () => {
    const { id, e } = await paying(14)
    await call(db, users[0], 'set_share', { p_match: id, p_on: true })
    await settle(id, e[3], 'confirm')
    await call(db, users[3], 'leave_match', { p_match: id })
    let m = await get(id)
    expect([m.share_cents, m.share_now, m.paid]).toEqual([1786, 2084, 0])
    expect(m.payments![0]).toMatchObject({ entry_id: null, status: 'confirmed', amount_cents: 1786 })
    await join(id, m.pin!, 3, 4)
    m = await get(id)
    expect([m.paid, m.payments!.length]).toEqual([1, 1])
    await expect(call(db, users[0], 'refund', { p_match: id, p_payment: m.payments![0].id })).rejects.toThrow(/continua/)
    await expect(call(db, users[0], 'set_share', { p_match: id, p_on: false })).rejects.toThrow(/pagamento/)
    await call(db, users[3], 'leave_match', { p_match: id })
    await call(db, users[0], 'set_share', { p_match: id, p_on: true })
    await call(db, users[0], 'refund', { p_match: id, p_payment: m.payments![0].id })
    m = await get(id)
    expect([m.share_cents, m.payments]).toEqual([2084, []])
  })

  it('partida cancelada não cobra, e o que entrou pode ser devolvido', async () => {
    const { id, e } = await paying()
    await call(db, users[0], 'set_share', { p_match: id, p_on: true })
    await settle(id, e[1], 'confirm')
    await call(db, users[0], 'cancel_match', { p_match: id, p_cancel: true })
    await expect(call(db, users[2], 'pay', { p_match: id })).rejects.toThrow(/cancelada/)
    const m = await get(id)
    await expect(call(db, users[1], 'refund', { p_match: id, p_payment: m.payments![0].id })).rejects.toThrow(/organiza/)
    await call(db, users[0], 'refund', { p_match: id, p_payment: m.payments![0].id })
    expect((await get(id)).payments).toEqual([])
  })
})

it('estatísticas do jogador somam os jogos e respeitam quem pode ver', async () => {
  const id = await call<string>(db, users[0], 'create_match', { p_place: 'Arena', p_field: '', p_starts_at: iso(0.5), p_duration: 60, p_total_cents: 0, p_pix: '' })
  await call(db, users[0], 'add_entries', { p_match: id, p_people: users.slice(8, 20).map((player_id) => ({ player_id })) })
  const e = (await get(id)).entries.map((x) => x.id)
  await call(db, users[0], 'save_draw', { p_match: id, p_teams: [e.slice(0, 6), e.slice(6)], p_keepers: [], p_order: e })
  await call(db, users[0], 'start_match', { p_match: id, p_start: true })
  const stats = (u: string, p: string) => call<PlayerStats>(db, u, 'player_stats', { p_player: p })
  const count = (await stats(users[8], users[8])).games.length
  for (const [a, b] of [[2, 1], [0, 0], [1, 3], [3, 0]]) await call(db, users[0], 'add_round', { p_match: id, p_a: 0, p_b: 1, p_score_a: a, p_score_b: b })
  expect((await stats(users[8], users[8])).games.length).toBe(count) // só depois de finalizar
  await call(db, users[0], 'finish_match', { p_match: id, p_done: true })
  await call(db, users[8], 'save_stats', { p_match: id, p_entry: e[0], p_stats: { goals: 2, passes: 8 } })
  const own = await stats(users[8], users[8])
  expect(own.games.find((g) => g.id === id)).toMatchObject({ wins: 2, draws: 1, losses: 1, goals: 2, passes: 8, assists: null })
  expect([own.level, own.level_before]).toEqual([null, null])
  expect((await stats(users[9], users[14])).games.find((g) => g.id === id)).toMatchObject({ wins: 1, draws: 1, losses: 2 })
  expect((await stats(users[9], users[14])).level).toBeNull()
  expect((await stats(users[0], users[8])).level).toBeGreaterThan(1)
  const lone = (await db.query<{ id: string }>('insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id',
    ['so@x.invalid', { full_name: 'Só Teste', username: 'so.teste', phone: '18990009999', stars: 3, position: 'meio' }])).rows[0].id
  await expect(stats(lone, users[8])).rejects.toThrow(/mesma partida/)
  await expect(call(db, null, 'player_stats', { p_player: users[8] })).rejects.toThrow(/permission denied/)
})
