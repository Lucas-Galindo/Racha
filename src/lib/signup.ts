/** Confere o cadastro. Roda no navegador e de novo no servidor. */
export function signupError(f: Record<string, string>): string | null {
  const digits = (f.phone ?? '').replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '')
  if ((f.full_name ?? '').trim().length < 2) return 'Escreva seu nome completo.'
  if (!/^[a-z][a-z0-9_.]{2,19}$/.test((f.username ?? '').trim().toLowerCase()))
    return 'O usuário começa com letra e tem de 3 a 20 caracteres, sem espaço nem acento.'
  if (!/^\d{10,11}$/.test(digits)) return 'Escreva o telefone com DDD.'
  if (f.email?.trim() && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.email.trim())) return 'Esse e-mail não parece certo.'
  if (!/^[1-5]$/.test(f.stars ?? '')) return 'Toque nas estrelas para dizer seu nível.'
  if (!['goleiro', 'defesa', 'meio', 'ataque', 'livre'].includes(f.position ?? '')) return 'Escolha sua posição.'
  if ((f.password ?? '').length < 8) return 'A senha precisa ter pelo menos 8 caracteres.'
  return null
}
