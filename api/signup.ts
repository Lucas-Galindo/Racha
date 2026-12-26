import { admin, body, json, openSession } from './_shared.js'
import { signupError } from '../src/lib/signup.js'

export async function POST(req: Request) {
  const f = await body(req)
  const invalid = signupError(f)
  if (invalid) return json(400, { error: invalid })

  const db = admin()
  const ip = req.headers.get('x-real-ip') ?? 'desconhecido'
  const { data: allowed } = await db.rpc('signup_allowed', { p_ip: ip })
  if (!allowed) return json(429, { error: 'Muitos cadastros seguidos. Tente mais tarde.' })

  const { data: taken } = await db.rpc('signup_conflict', {
    p_username: f.username, p_phone: f.phone, p_email: f.email ?? '',
  })
  if (taken) return json(409, { error: TAKEN[taken as keyof typeof TAKEN] })

  // O Supabase exige um e-mail por conta. Como aqui ele é opcional, a conta usa
  // um endereço interno, e o e-mail da pessoa fica nos dados privados dela.
  const email = `${crypto.randomUUID()}@jogador.invalid`
  const { full_name, username, phone, stars, position } = f
  const { error } = await db.auth.admin.createUser({
    email, password: f.password, email_confirm: true,
    user_metadata: { full_name, username, phone, email: f.email ?? '', stars: Number(stars), position },
  })
  if (error) return json(400, { error: 'Não deu para criar a conta. Confira os dados.' })
  const session = await openSession(email, f.password)
  return session ? json(200, session) : json(500, { error: 'Conta criada. Agora entre com sua senha.' })
}

const TAKEN = {
  username: 'Esse nome de usuário já existe. Escolha outro.',
  phone: 'Esse telefone já tem cadastro. Tente entrar.',
  email: 'Esse e-mail já tem cadastro. Tente entrar.',
}
