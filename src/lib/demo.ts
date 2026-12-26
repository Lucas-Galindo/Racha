import { PGlite } from '@electric-sql/pglite'
import { DEMO_LOGIN, friendly, type Backend } from './backend'
import { drawTeams } from './draw'
import { call, setup, upgrade } from './pg'
import { signupError } from './signup'
import type { Match, Position } from './types'

/**
 * Demonstração: um Postgres dentro do navegador, com a mesma migração do
 * banco de verdade. Serve para conhecer o app sem conta nem servidor.
 * Todas as pessoas abaixo são inventadas.
 */
const CAST: [string, number, Position][] = [
  ['Rafa Monteiro', 4, 'meio'], ['Caio Bragança', 5, 'ataque'], ['Téo Vilela', 3, 'defesa'], ['Nando Peixoto', 2, 'livre'],
  ['Igor Salles', 4, 'defesa'], ['Bento Araripe', 3, 'goleiro'], ['Duda Farias', 5, 'meio'], ['Léo Camargo', 1, 'livre'],
  ['Vitor Quintela', 3, 'ataque'], ['Murilo Prates', 2, 'defesa'], ['Jonas Tavares', 4, 'ataque'], ['Edu Valadão', 3, 'meio'],
  ['Cauê Rezende', 2, 'ataque'], ['Tito Moura', 4, 'goleiro'], ['Gui Sampaio', 3, 'livre'], ['Beto Lacerda', 1, 'defesa'],
  ['Alan Figueira', 5, 'defesa'], ['Neto Barreto', 3, 'meio'], ['Yuri Castanho', 2, 'meio'], ['Davi Portela', 4, 'livre'],
  ['Caio Menezes', 3, 'defesa'], ['Ravi Nogueira', 2, 'ataque'], ['Lipe Andrade', 3, 'livre'],
]
const KEY = 'racha-demo-user'


const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

async function hash(text: string) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`racha:${text}`))
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

async function addUser(db: PGlite, meta: Record<string, unknown>, password: string) {
  const r = await db.query<{ id: string }>(
    'insert into auth.users (email, encrypted_password, raw_user_meta_data) values ($1, $2, $3) returning id',
    [`${crypto.randomUUID()}@jogador.invalid`, await hash(password), meta],
  )
  return r.rows[0].id
}

/** Próximo dia da semana pedido, no horário de Brasília. */
function next(weekday: number, hour: number, weeks = 0) {
  const d = new Date(Date.now() - 3 * 3600e3)
  d.setUTCDate(d.getUTCDate() + ((weekday - d.getUTCDay() + 7) % 7 || 7) + weeks * 7)
  d.setUTCHours(hour + 3, 0, 0, 0)
  return d.toISOString()
}

async function seed(db: PGlite) {
  const ids: string[] = []
  for (const [i, [full_name, stars, position]] of CAST.entries())
    ids.push(await addUser(db, {
      full_name, stars, position, username: plain(full_name).replace(/[^a-z]+/g, '.'),
      phone: `1190000${String(i).padStart(4, '0')}`,
    }, DEMO_LOGIN.password))
  const people = (n: number) => ids.slice(0, n).map((player_id) => ({ player_id }))
  const make = async (owner: string, place: string, field: string, at: string, min: number, cents: number, n: number) => {
    const m = await call<string>(db, owner, 'create_match', {
      p_place: place, p_field: field, p_starts_at: at, p_duration: min, p_total_cents: cents, p_pix: '',
    })
    await call(db, owner, 'add_entries', { p_match: m, p_people: people(n) })
    return m
  }
  const big = await make(ids[0], 'Arena Beira-Rio', '3', next(6, 17), 90, 36000, 21)
  await make(ids[0], 'Society do Parque', '1', next(3, 20), 60, 24000, 13)
  await make(ids[1], 'Quadra da Vila', '', next(6, 9, 1), 60, 18000, 9)
  const m = await call<Match>(db, ids[0], 'get_match', { p_match: big })
  const d = drawTeams(m.entries.filter((e) => e.playing).map((e) => ({ ...e, stars: e.stars ?? 3 })))
  await call(db, ids[0], 'save_draw', { p_match: big, p_teams: d.teams, p_keepers: d.keepers, p_order: d.turn_order })
}

async function open(): Promise<PGlite> {
  // Duas abas não podem abrir o mesmo banco: a segunda usa um em memória.
  const mine = await new Promise<boolean>((done) => {
    if (!navigator.locks) return done(false)
    void navigator.locks.request('racha-demo', { ifAvailable: true }, (lock) => {
      done(!!lock)
      return lock ? new Promise(() => {}) : undefined
    })
  })
  const at = mine ? 'idb://racha-demo-1' : undefined
  let db = new PGlite(at)
  // Se a primeira abertura foi interrompida no meio, o banco ficou pela metade: recomeça do zero.
  const r = await db.query<{ ready: boolean }>(
    `select to_regclass('public.demo_ready') is not null as ready`)
  if (r.rows[0].ready) {
    await upgrade(db)
    return db
  }
  if (mine) {
    await db.close()
    await new Promise<void>((done, fail) => {
      const del = indexedDB.deleteDatabase('/pglite/racha-demo-1')
      del.onsuccess = () => done()
      del.onerror = del.onblocked = () => fail(new Error('Feche as outras abas do Racha e tente de novo.'))
    })
    db = new PGlite(at)
  }
  await setup(db)
  await seed(db)
  await db.exec('create table public.demo_ready ()')
  return db
}

export async function demoBackend(): Promise<Backend> {
  const db = await open()
  const user = () => localStorage.getItem(KEY)
  const enter = (id: string) => localStorage.setItem(KEY, id)

  const api: Backend = {
    demo: true,
    async signedIn() {
      return !!user() && !!(await call(db, user(), 'me'))
    },
    async signIn(identifier, password) {
      const r = await call<{ blocked: boolean; email: string | null }>(db, null, 'resolve_login', { p_identifier: identifier }, 'service_role')
      if (r.blocked) throw new Error('Muitas tentativas. Espere 15 minutos.')
      const u = await db.query<{ id: string }>('select id from auth.users where email = $1 and encrypted_password = $2', [r.email, await hash(password)])
      if (!u.rows[0]) throw new Error('Usuário ou senha não conferem.')
      enter(u.rows[0].id)
    },
    async signUp(form) {
      const invalid = signupError(form)
      if (invalid) throw new Error(invalid)
      const taken = await call<string | null>(db, null, 'signup_conflict', {
        p_username: form.username, p_phone: form.phone, p_email: form.email ?? '',
      }, 'service_role')
      if (taken) throw new Error('Esse usuário, telefone ou e-mail já tem cadastro.')
      const { password, ...meta } = form
      enter(await addUser(db, { ...meta, stars: Number(form.stars) }, password))
    },
    async signOut() {
      localStorage.removeItem(KEY)
    },
    async rpc<T>(name: string, args?: Record<string, unknown>) {
      try {
        return await call<T>(db, user(), name, args)
      } catch (e) {
        throw friendly((e as Error).message)
      }
    },
  }
  return api
}

