import type { PGlite } from '@electric-sql/pglite'
import init from '../../supabase/migrations/0001_init.sql?raw'
import levels from '../../supabase/migrations/0002_nivel_do_organizador.sql?raw'
import live from '../../supabase/migrations/0003_jogo_ao_vivo.sql?raw'
import begin from '../../supabase/migrations/0004_comecar_e_finalizar.sql?raw'
import person from '../../supabase/migrations/0005_estatisticas_do_jogador.sql?raw'
import money from '../../supabase/migrations/0006_pagamentos.sql?raw'

/** O mínimo do Supabase que a migração usa: papéis, auth.users e auth.uid(). */
export const SUPABASE_STUB = `
  create role anon; create role authenticated; create role service_role;
  create schema auth;
  create table auth.users (
    id uuid primary key default gen_random_uuid(),
    email text unique, encrypted_password text, raw_user_meta_data jsonb
  );
  create function auth.uid() returns uuid language sql stable as
    $$ select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid $$;
  grant usage on schema auth, public to anon, authenticated, service_role;
  grant execute on function auth.uid() to anon, authenticated, service_role;
`

export async function setup(db: PGlite) {
  await db.exec(SUPABASE_STUB)
  await db.exec(init)
  await upgrade(db)
}

/** Aplica o que faltar em um banco criado por uma versão anterior do app. */
export async function upgrade(db: PGlite) {
  const steps = [
    [`to_regclass('app.ratings')`, levels],
    [`to_regclass('app.rounds')`, live],
    [`to_regprocedure('public.start_match(uuid, boolean)')`, begin],
    [`to_regprocedure('public.player_stats(uuid)')`, person],
    [`to_regclass('app.payments')`, money],
  ]
  for (const [made, sql] of steps) {
    const r = await db.query<{ done: boolean }>(`select ${made} is not null as done`)
    if (!r.rows[0].done) await db.exec(sql)
  }
}

export type Role = 'anon' | 'authenticated' | 'service_role'

/** Chama uma função do banco como a API do Supabase chamaria. */
export async function call<T>(
  db: PGlite,
  user: string | null,
  name: string,
  args: Record<string, unknown> = {},
  role: Role = user ? 'authenticated' : 'anon',
): Promise<T> {
  const keys = Object.keys(args)
  const list = keys.map((k, i) => `${k} => $${i + 1}`).join(', ')
  return db.transaction(async (tx) => {
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [user ? JSON.stringify({ sub: user }) : ''])
    await tx.exec(`set local role ${role}`)
    const r = await tx.query<{ r: T }>(`select public.${name}(${list}) as r`, keys.map((k) => args[k]))
    return r.rows[0]?.r as T
  })
}
