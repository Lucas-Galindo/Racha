import { admin, body, json, openSession } from './_shared.js'

// Mesma resposta para conta inexistente e senha errada, para não revelar quem tem cadastro.
const WRONG = 'Usuário ou senha não conferem.'

export async function POST(req: Request) {
  const { identifier, password } = await body(req)
  if (!identifier || !password) return json(400, { error: 'Preencha usuário e senha.' })
  const { data, error } = await admin().rpc('resolve_login', { p_identifier: identifier })
  if (error) return json(500, { error: 'Não deu para entrar agora. Tente de novo.' })
  if (data.blocked) return json(429, { error: 'Muitas tentativas. Espere 15 minutos.' })
  const session = data.email ? await openSession(data.email, password) : null
  return session ? json(200, session) : json(401, { error: WRONG })
}
