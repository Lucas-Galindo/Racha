import { createClient } from '@supabase/supabase-js'

const need = (name: string) => {
  const v = process.env[name]
  if (!v) throw new Error(`Falta a variável ${name}`)
  return v
}
const options = { auth: { persistSession: false, autoRefreshToken: false } }

/** Cliente com a chave secreta. Só existe no servidor. */
export const admin = () => createClient(need('VITE_SUPABASE_URL'), need('SUPABASE_SECRET_KEY'), options)
export const visitor = () => createClient(need('VITE_SUPABASE_URL'), need('VITE_SUPABASE_PUBLISHABLE_KEY'), options)

export const json = (status: number, body: unknown) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })

export async function body(req: Request): Promise<Record<string, string>> {
  const raw: unknown = await req.json().catch(() => null)
  if (!raw || typeof raw !== 'object') return {}
  return Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, v == null ? '' : String(v)]))
}

/** Entra com o e-mail interno e devolve só o que o navegador precisa. */
export async function openSession(email: string, password: string) {
  const { data } = await visitor().auth.signInWithPassword({ email, password })
  if (!data.session) return null
  return { access_token: data.session.access_token, refresh_token: data.session.refresh_token }
}
