/** Tamanhos de jogo fechados: 2 times de 5+1, 2 de 6+1, 3 de 6 mais 2 goleiros. */
export const SIZES = [12, 14, 20] as const

export const TEAMS = [
  { name: 'Vermelho', emoji: '🔴', key: 'red' },
  { name: 'Azul', emoji: '🔵', key: 'blue' },
  { name: 'Branco', emoji: '⚪', key: 'white' },
] as const

/** Próximo tamanho a completar, ou null quando já são 20. */
export function nextSize(confirmed: number): number | null {
  return SIZES.find((s) => s > confirmed) ?? null
}

const people = (n: number) => (n === 1 ? '1 pessoa' : `${n} pessoas`)

/** Resume a lista em uma frase para quem não conhece a regra das vagas. */
export function explainList(confirmed: number, playing: number): string {
  const waiting = confirmed - playing
  const next = nextSize(confirmed)
  const missing = next ? next - confirmed : 0
  const verb = missing === 1 ? 'Falta' : 'Faltam'
  if (!playing) return `${verb} ${people(missing)} para fechar 2 times.`
  if (playing >= 20) return waiting ? `3 times fechados e ${waiting} na espera.` : '3 times fechados.'
  if (playing > 14) return `3 times, um deles incompleto. ${verb} ${missing} para 20.`
  const goal = next === 14 ? '2 times de 7' : '3 times'
  const tail = `${verb} ${missing} para ${goal}.`
  return waiting ? `${waiting} na espera. ${tail}` : `2 times fechados. ${tail}`
}
