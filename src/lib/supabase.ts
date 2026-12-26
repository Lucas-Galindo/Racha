import { createClient } from '@supabase/supabase-js'
import { friendly, type Backend } from './backend'

export function supabaseBackend(): Backend {
  const sb = createClient(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY)

  async function open(path: string, form: Record<string, string>) {
    let res: Response
    try {
      res = await fetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      })
    } catch {
      throw friendly('Failed to fetch')
    }
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(data.error ?? 'Não deu certo. Tente de novo.')
    const { error } = await sb.auth.setSession(data)
    if (error) throw friendly(error.message)
  }

  return {
    demo: false,
    signedIn: async () => !!(await sb.auth.getSession()).data.session,
    signIn: (identifier, password) => open('/api/login', { identifier, password }),
    signUp: (form) => open('/api/signup', form),
    signOut: async () => void (await sb.auth.signOut({ scope: 'local' })),
    async rpc<T>(name: string, args?: Record<string, unknown>) {
      const { data, error } = await sb.rpc(name, args)
      if (error) throw friendly(error.message)
      return data as T
    },
  }
}
