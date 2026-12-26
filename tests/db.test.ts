import { PGlite } from '@electric-sql/pglite'
import { beforeAll, describe, expect, it } from 'vitest'
import init from '../supabase/migrations/0001_init.sql?raw'
import { call, setup, SUPABASE_STUB, upgrade } from '../src/lib/pg'
import type { Match, MatchSummary } from '../src/lib/types'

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
    await expect(call(db, u, 'remove_entry', { p_match: id, p_entry: e })).rejects.toThrow(/criou/)
    await expect(call(db, u, 'add_entries', { p_match: id, p_people: [] })).rejects.toThrow(/criou/)
    await expect(call(db, u, 'save_draw', { p_match: id, p_teams: [], p_keepers: [], p_order: [] })).rejects.toThrow(/criou/)
    await expect(call(db, u, 'choose_three', { p_match: id, p_keep: true })).rejects.toThrow(/criou/)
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
    await expect(rate(id, seen.entries[0].id, 1, users[1])).rejects.toThrow(/criou/)
    await expect(rate(id, seen.entries[0].id, 6)).rejects.toThrow(/check/)
    await rate(id, seen.entries[2].id, 1)
    expect((await get(id)).entries[2].stars).toBe(1)
  })
  it('a migração 0002 preserva um banco que já está em uso', async () => {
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
    expect(after.entries).toEqual([{ ...before.entries[0], self_stars: 4 }])
    await expect(call(old, null, 'set_level', { p_match: id, p_entry: after.entries[0].id, p_stars: 1 })).rejects.toThrow(/permission denied/)
  })
})
