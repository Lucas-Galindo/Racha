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
  const make = async (owner: string, place: string, field: string, at: string, min: number, cents: number, n: number, pin: string) => {
    const m = await call<string>(db, owner, 'create_match', {
      p_place: place, p_field: field, p_starts_at: at, p_duration: min, p_total_cents: cents, p_pix: 'racha@exemplo.com',
    })
    await call(db, owner, 'add_entries', { p_match: m, p_people: people(n) })
    // PIN fixo: o convite de um aparelho também abre na demonstração de outro.
    await db.query('update app.matches set pin = $1 where id = $2', [pin, m])
    return m
  }
  const me = ids[0]
  const read = (id: string) => call<Match>(db, me, 'get_match', { p_match: id })
  const draw = async (id: string) => {
    const m = await read(id)
    const d = drawTeams(m.entries.filter((e) => e.playing).map((e) => ({ ...e, stars: e.level ?? 3 })))
    await call(db, me, 'save_draw', { p_match: id, p_teams: d.teams, p_keepers: d.keepers, p_order: d.turn_order })
    return { entries: m.entries, teams: d.teams }
  }
  const soon = (min: number) => new Date(Date.now() + min * 60e3).toISOString()

  // Sorteio com semente: a demonstração fica igual em todo aparelho.
  let x = 11
  const rnd = () => (x = (x * 48271) % 2147483647) / 2147483647
  const pick = <T,>(list: T[], weight: (v: T) => number) => {
    let at = rnd() * list.reduce((t, v) => t + weight(v), 0)
    return list.find((v) => (at -= weight(v)) < 0) ?? list[0]
  }

  /** Joga uma partida de 20: quem vence fica, e os gols dos jogadores batem com o placar. */
  const play = async (id: string, rounds: number, scores: number[][]) => {
    const { entries, teams } = await draw(id)
    await call(db, me, 'start_match', { p_match: id, p_start: true })
    const by = new Map(entries.map((e) => [e.id, e]))
    const tally = new Map<string, { goals: number; assists: number }>(entries.filter((e) => e.playing).map((e) => [e.id, { goals: 0, assists: 0 }]))
    const skill = (e: string) => by.get(e)!.self_stars ?? 3
    const attack = (e: string) => skill(e) * ({ ataque: 3, meio: 2, livre: 1.2, defesa: 0.6, goleiro: 0.1 })[by.get(e)!.position]
    let [stay, rival, out] = [0, 1, 2]
    for (let i = 0; i < rounds; i++) {
      const [p, q] = scores[Math.floor(rnd() * scores.length)]
      const power = (t: number) => teams[t].reduce((n, e) => n + skill(e), 0) ** 3
      const first = rnd() * (power(stay) + power(rival)) < power(stay)
      const [sa, sb] = first ? [p, q] : [q, p]
      await call(db, me, 'add_round', { p_match: id, p_a: stay, p_b: rival, p_score_a: sa, p_score_b: sb })
      for (const [t, n] of [[stay, sa], [rival, sb]])
        for (let g = 0; g < n; g++) {
          const scorer = pick(teams[t], attack)
          tally.get(scorer)!.goals++
          if (rnd() < 0.7) tally.get(pick(teams[t].filter((e) => e !== scorer), skill))!.assists++
        }
      const wins = sa >= sb ? stay : rival
      ;[stay, rival, out] = [wins, out, wins === stay ? rival : stay]
    }
    await db.query('update app.rounds set elapsed_ms = 190000 + (seq * 7919) % 220000 where match_id = $1', [id])
    return { entries, tally, skill }
  }
  const SCORES = [[1, 0], [2, 1], [3, 1], [3, 0], [1, 1], [2, 0], [3, 2], [0, 0]]

  // Cinco jogos terminados, do mais antigo para o mais novo: o nível anda de um para o outro.
  const DAY = 24 * 60
  for (const [i, [place, field, daysAgo, rounds]] of ([
    ['Arena Beira-Rio', '3', 28, 7], ['Campo do Lago', '2', 21, 8], ['Arena Beira-Rio', '3', 14, 7], ['Society do Parque', '1', 7, 8], ['Arena Beira-Rio', '3', 1, 9],
  ] as [string, string, number, number][]).entries()) {
    const id = await make(me, place, field, soon(30), 90, 36000, 20, String(200001 + i))
    const { entries, tally, skill } = await play(id, rounds, SCORES)
    await call(db, me, 'finish_match', { p_match: id, p_done: true })
    for (const e of entries.filter((y) => y.playing)) {
      const g = (bonus: number) => Math.min(10, Math.max(1, Math.round(skill(e.id) * 1.2 + 2.5 + bonus + rnd() * 2 - 1)))
      const back = e.position === 'defesa' || e.position === 'goleiro' ? 1 : 0
      await call(db, e.player_id, 'save_stats', { p_match: id, p_entry: e.id, p_stats: {
        ...tally.get(e.id)!, dribbles: g(-back), passes: g(0), intercepts: g(back), steals: g(back) } })
    }
    // Pagamentos: no jogo de ontem há de tudo; no anterior, dois atrasados; nos outros, tudo certo.
    await call(db, me, 'set_share', { p_match: id, p_on: true })
    for (const [n, e] of entries.filter((y) => y.playing).entries()) {
      if ((i === 4 && n % 5 === 3) || (i === 3 && (n === 7 || n === 14))) continue
      if (n) await call(db, e.player_id, 'pay', { p_match: id })
      if (i < 4 || n % 5 !== 2) await call(db, me, 'settle', { p_match: id, p_entry: e.id, p_action: 'confirm' })
    }
    const at = new Date(Date.parse(next(new Date().getUTCDay(), 20)) - (7 + daysAgo) * DAY * 60e3).toISOString()
    await db.query("update app.matches set starts_at = $1, started_at = $1, finished_at = $1::timestamptz + interval '95 minutes' where id = $2", [at, id])
  }

  // Um jogo acontecendo agora, com a quinta rodada em andamento.
  const now = await make(me, 'Arena Beira-Rio', '3', soon(30), 90, 36000, 20, '444444')
  await play(now, 4, SCORES)
  await db.query('update app.matches set starts_at = $1, started_at = $1 where id = $2', [soon(-32), now])
  const last = (await read(now)).rounds!.at(-1)!
  const winner = last.score_a >= last.score_b ? last.a : last.b
  const [p_a, p_b] = [winner, 3 - last.a - last.b].sort()
  await call(db, me, 'start_round', { p_match: now, p_a, p_b, p_keepers: (await read(now)).draw!.keepers, p_turns: [] })
  const open = (await read(now)).rounds!.at(-1)!
  await call(db, me, 'add_goal', { p_match: now, p_round: open.id, p_a: 1, p_b: 0 })

  // Um com a lista enchendo e um de outro organizador.
  await make(me, 'Society do Parque', '1', next(3, 20), 60, 24000, 17, '555555')
  const other = await make(ids[1], 'Quadra da Vila', '', next(6, 9, 1), 60, 18000, 12, '666666')
  await call(db, ids[1], 'set_share', { p_match: other, p_on: true })
  return me
}

// ───────── Guardar entre visitas ─────────
// O banco roda na memória e uma cópia compactada fica no navegador. Gravar o
// Postgres direto no IndexedDB, arquivo por arquivo, deixava a abertura muito lenta.

const RESET = 'racha-demo-reset'
/** Mude o número quando os dados inventados mudarem. */
const COPY = 'v4'
type Saved = { at: number; dump: Blob }

const store = <T,>(mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T>) =>
  new Promise<T>((done, fail) => {
    const o = indexedDB.open('racha-demo-copy', 1)
    o.onupgradeneeded = () => o.result.createObjectStore('copy')
    o.onerror = () => fail(o.error)
    o.onsuccess = () => {
      const tx = o.result.transaction('copy', mode)
      const r = work(tx.objectStore('copy'))
      tx.oncomplete = () => { o.result.close(); done(r.result) }
      tx.onerror = tx.onabort = () => { o.result.close(); fail(tx.error) }
    }
  })

let made = 0
const save = async (db: PGlite) => {
  const dump = await db.dumpDataDir('gzip')
  await store('readwrite', (s) => s.put({ at: made, dump } satisfies Saved, COPY))
}

async function open(): Promise<PGlite> {
  if (localStorage.getItem(RESET)) await store('readwrite', (s) => s.clear()).catch(() => {})
  else {
    const old = await store<Saved | undefined>('readonly', (s) => s.get(COPY)).catch(() => undefined)
    // Depois de 6 horas o jogo "de agora" já venceu: melhor começar de novo.
    if (old && Date.now() - old.at < 6 * 3600e3) {
      try {
        const db = new PGlite({ loadDataDir: old.dump })
        await db.waitReady
        await upgrade(db)
        made = old.at
        return db
      } catch { /* cópia estragada: monta outra */ }
    }
  }
  const db = new PGlite()
  await setup(db)
  localStorage.setItem(KEY, await seed(db)) // já entra como quem organiza
  localStorage.removeItem(RESET)
  made = Date.now()
  void save(db).catch(() => {}) // sem espaço para guardar: funciona até fechar a página
  return db
}

export async function demoBackend(): Promise<Backend> {
  const db = await open()
  const user = () => localStorage.getItem(KEY)
  let timer = 0
  const saveSoon = () => {
    clearTimeout(timer)
    timer = window.setTimeout(() => void save(db).catch(() => {}), 1200)
  }
  const enter = (id: string) => { localStorage.setItem(KEY, id); saveSoon() }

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
        const r = await call<T>(db, user(), name, args)
        if (!/^(get_|my_|live$|me$|player_|search)/.test(name)) saveSoon()
        return r
      } catch (e) {
        throw friendly((e as Error).message)
      }
    },
  }
  return api
}

