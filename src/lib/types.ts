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
}

export interface Candidate {
  id: string
  name: string
  username: string
  stars: number
  position: Position
  photo_version: number
  exact: boolean
}
