export type Position = 'goleiro' | 'defesa' | 'meio' | 'ataque' | 'livre'

export const POSITIONS: { id: Position; label: string }[] = [
  { id: 'goleiro', label: 'Goleiro' },
  { id: 'defesa', label: 'Defesa' },
  { id: 'meio', label: 'Meio de campo' },
  { id: 'ataque', label: 'Ataque' },
  { id: 'livre', label: 'Sem classificação' },
]
export const positionLabel = (p: Position) => POSITIONS.find((x) => x.id === p)!.label

export interface Me {
  id: string
  full_name: string
  username: string
  stars: number
  position: Position
  photo_version: number
  phone: string
  email: string | null
}

export interface MatchSummary {
  id: string
  place: string
  field_number: string
  starts_at: string
  duration_min: number
  is_creator: boolean
  confirmed: number
  playing: number
  joined: boolean
  cancelled?: boolean
  finished?: boolean
  started?: boolean
  /** Joga, o valor foi liberado e ainda não avisou que pagou. */
  owes?: boolean
}

export interface Entry {
  id: string
  player_id: string | null
  guest: boolean
  name: string
  username: string | null
  /** Nível nesta partida. Só quem organiza recebe. */
  stars: number | null
  /** Estrelas do cadastro. Null para convidado e undefined em banco sem a migração 0002. */
  self_stars?: number | null
  /** Nível com casas decimais, o que o sorteio usa. Undefined em banco sem a migração 0003. */
  level?: number | null
  /** O que os jogos indicam, sem o ajuste desta partida. */
  auto?: number | null
  manual?: boolean | null
  position: Position
  photo_version: number
  playing: boolean
  phone: string | null
}

export interface Draw {
  id: string
  teams: string[][]
  keepers: string[]
  turn_order: string[]
  goal_turns: Record<string, number>
  stale: boolean
}

export interface Match {
  id: string
  place: string
  field_number: string
  starts_at: string
  duration_min: number
  three_teams: 'off' | 'full' | 'ask' | 'keep'
  is_creator: boolean
  creator_name: string
  pin: string | null
  pin_expires_at: string
  total_cents: number | null
  pix_key: string | null
  my_entry: string | null
  entries: Entry[]
  draw: Draw | null
  /** Daqui para baixo, tudo falta em banco sem a migração 0003. */
  now?: string
  /** is_creator vale para os dois anfitriões; is_owner, só para quem criou. */
  is_owner?: boolean
  co_id?: string | null
  co_name?: string | null
  goal_limit?: number
  round_min?: number
  /** Null quando valem as regras padrão. */
  rules?: string | null
  cancelled?: boolean
  finished_at?: string | null
  /** Quando um anfitrião tocou em "Começar partida". Undefined em banco sem a migração 0004. */
  started_at?: string | null
  over?: boolean
  /** Valor por pessoa. Null antes de liberar, undefined em banco sem a migração 0006. */
  share_cents?: number | null
  /** Quanto daria agora. Só para quem organiza. */
  share_now?: number | null
  paid?: number
  my_payment?: Pick<Payment, 'status' | 'amount_cents' | 'proof'> | null
  payments?: Payment[] | null
  rounds?: Round[]
  /** Os times de cada sorteio usado em alguma rodada. */
  lineups?: Record<string, string[][]>
  stats?: Record<string, Stats>
  suspended?: boolean
  suspensions?: { id: string; player_id: string; name: string; here: boolean }[] | null
}

export interface Payment {
  id: string
  /** Null quando a pessoa saiu da lista depois de pagar. */
  entry_id: string | null
  name: string
  status: 'sent' | 'confirmed' | 'refused'
  amount_cents: number
  proof: boolean
}

export interface PlayerStats {
  id: string
  name: string
  username: string
  position: Position
  photo_version: number
  /** Só para quem organizou alguma partida com esse jogador. */
  level: number | null
  level_before: number | null
  games: ({ id: string; place: string; field_number: string; starts_at: string; wins: number; draws: number; losses: number } & Record<StatKey, number | null>)[]
}

export interface Round {
  id: string
  draw_id: string
  a: number
  b: number
  score_a: number
  score_b: number
  keepers: string[]
  elapsed_ms: number
  running_since: string | null
  ended: boolean
}

export type StatKey = 'goals' | 'assists' | GradeKey
export type GradeKey = 'dribbles' | 'passes' | 'intercepts' | 'steals'
export type Stats = Record<StatKey, number | null> & {
  /** O que quem organiza corrigiu. */
  fixed: StatKey[]
}
export const GRADES: { id: GradeKey; label: string }[] = [
  { id: 'dribbles', label: 'Dribles' },
  { id: 'passes', label: 'Passes' },
  { id: 'intercepts', label: 'Interceptações' },
  { id: 'steals', label: 'Roubadas de bola' },
]

export interface Candidate {
  id: string
  name: string
  username: string
  stars: number
  position: Position
  photo_version: number
  exact: boolean
}
