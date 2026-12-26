import { BASE } from './base'

export interface Backend {
  demo: boolean
  signedIn(): Promise<boolean>
  signIn(identifier: string, password: string): Promise<void>
  signUp(form: Record<string, string>): Promise<void>
  signOut(): Promise<void>
  rpc<T>(name: string, args?: Record<string, unknown>): Promise<T>
}

/** Troca erro técnico por uma frase que ajuda. As mensagens do banco já vêm em português. */
export function friendly(message: string): Error {
  if (/failed to fetch|networkerror|load failed/i.test(message)) return new Error('Sem conexão. Confira a internet e tente de novo.')
  if (/violates|invalid input|out of range|null value/i.test(message)) return new Error('Confira os dados digitados e tente de novo.')
  if (/could not find the function/i.test(message)) return new Error('Essa parte do app ainda está sendo ligada. Tente mais tarde.')
  if (/jwt|permission denied/i.test(message)) return new Error('Sua sessão terminou. Entre de novo.')
  return new Error(message)
}

const configured = !BASE && import.meta.env.VITE_SUPABASE_URL && import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY

let ready: Promise<Backend> | null = null
/** Usa o Supabase quando configurado. Senão, ou em /demo, abre a demonstração local. */
export const backend = () =>
  (ready ??= (configured
    ? import('./supabase').then((m) => m.supabaseBackend())
    : import('./demo').then((m) => m.demoBackend())
  ).catch((e) => {
    ready = null // para o "Tentar de novo" tentar mesmo
    throw e
  }))

export const rpc = async <T = void>(name: string, args?: Record<string, unknown>) =>
  (await backend()).rpc<T>(name, args)

/** Conta inventada que a demonstração oferece na tela de entrada. */
export const DEMO_LOGIN = { identifier: 'rafa.monteiro', password: 'demonstracao' }
