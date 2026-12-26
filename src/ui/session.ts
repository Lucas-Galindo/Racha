import { createContext, useContext } from 'react'
import type { Me } from '../lib/types'

export const Session = createContext<{ me: Me; reload: () => Promise<void> } | null>(null)
export const useSession = () => useContext(Session)!
