import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { POST as login } from '../api/login'
import { POST as signup } from '../api/signup'

/** Finge o Supabase: confere as chamadas sem precisar de projeto nem de chave. */
const calls: { path: string; key: string | null; body: Record<string, unknown> }[] = []
let replies: Record<string, unknown> = {}
const session = { access_token: 'a', refresh_token: 'r', expires_in: 3600, token_type: 'bearer', user: { id: 'u' } }
const post = (body: unknown) => new Request('https://x.test/api', { method: 'POST', body: JSON.stringify(body) })
const form = { full_name: 'Pessoa Teste', username: 'pessoa', phone: '(11) 90000-0000', email: '', stars: '3', position: 'meio', password: 'inventada-1' }

beforeEach(() => {
  calls.length = 0
  vi.stubEnv('VITE_SUPABASE_URL', 'https://sb.test')
  vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', 'publica')
  vi.stubEnv('SUPABASE_SECRET_KEY', 'secreta')
  vi.stubGlobal('fetch', async (url: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(url)).pathname
    calls.push({ path, key: new Headers(init?.headers).get('apikey'), body: JSON.parse(String(init?.body ?? '{}')) })
    return Response.json(replies[path] ?? null, { status: path in replies ? 200 : 400 })
  })
})
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })

it('cadastra com a chave secreta e abre a sessão com a pública', async () => {
  replies = { '/rest/v1/rpc/signup_allowed': true, '/rest/v1/rpc/signup_conflict': '', '/auth/v1/admin/users': { id: 'u' }, '/auth/v1/token': session }
  const r = await signup(post(form))
  expect([r.status, await r.json()]).toEqual([200, { access_token: 'a', refresh_token: 'r' }])
  expect(calls.map((c) => c.key)).toEqual(['secreta', 'secreta', 'secreta', 'publica'])
  expect(calls[2].body.user_metadata).not.toHaveProperty('password')
})
it('recusa cadastro inválido sem chamar o banco', async () => {
  expect((await signup(post({ ...form, stars: '9' }))).status).toBe(400)
  expect(calls).toHaveLength(0)
})
it('login: mesma resposta para conta inexistente e senha errada', async () => {
  replies = { '/rest/v1/rpc/resolve_login': { blocked: false, email: null } }
  const a = await login(post({ identifier: 'x', password: 'y' }))
  replies = { '/rest/v1/rpc/resolve_login': { blocked: false, email: 'e@x.invalid' } }
  const b = await login(post({ identifier: 'x', password: 'y' }))
  expect([a.status, b.status]).toEqual([401, 401])
  expect(await a.json()).toEqual(await b.json())
  replies['/auth/v1/token'] = session
  expect((await login(post({ identifier: 'x', password: 'y' }))).status).toBe(200)
})
