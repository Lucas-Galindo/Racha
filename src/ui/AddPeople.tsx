import { useState } from 'react'
import { rpc } from '../lib/backend'
import { POSITIONS, positionLabel, type Candidate, type Entry, type Position } from '../lib/types'
import { parseList } from '../lib/whatsapp'
import { Disc, Field, oops, Sheet, Stars, toast } from './bits'

type Choice =
  | { kind: 'player'; who: Candidate }
  | { kind: 'guest'; stars: number; position: Position }
  | { kind: 'skip' }
interface Row { name: string; candidates: Candidate[]; choice: Choice | null; query: string }

function guess(candidates: Candidate[]): Choice | null {
  const exact = candidates.filter((c) => c.exact)
  const one = exact.length === 1 ? exact[0] : candidates.length === 1 ? candidates[0] : null
  return one && { kind: 'player', who: one }
}

export function AddPeople({ matchId, entries, banned, onClose, onDone }: {
  matchId: string; entries: Entry[]; /** Quem cumpre gancho nesta partida. */ banned: string[]; onClose: () => void; onDone: () => Promise<void>
}) {
  const [text, setText] = useState('')
  const [rows, setRows] = useState<Row[] | null>(null)
  const [busy, setBusy] = useState(false)
  const inMatch = new Set(entries.map((e) => e.player_id))
  const patch = (i: number, p: Partial<Row>) => setRows((r) => r!.map((x, j) => (j === i ? { ...x, ...p } : x)))

  const find = (names: string[]) => rpc<{ name: string; candidates: Candidate[] }[]>('match_names', { p_names: names })

  async function search() {
    const names = parseList(text)
    if (!names.length) return toast('Não achei nomes nesse texto.')
    setBusy(true)
    try {
      setRows((await find(names)).map((r) => ({ ...r, choice: guess(r.candidates), query: '' })))
    } catch (e) { oops(e) }
    setBusy(false)
  }
  async function retry(i: number) {
    const q = rows![i].query.trim()
    if (q.length < 2) return
    try {
      const [r] = await find([q])
      patch(i, { candidates: r.candidates, choice: guess(r.candidates) })
      if (!r.candidates.length) toast(`Ninguém cadastrado como ${q}.`)
    } catch (e) { oops(e) }
  }

  // A mesma pessoa pode aparecer duas vezes na lista colada, com nomes diferentes.
  const used = new Map<string, number>()
  rows?.forEach((r, i) => { if (r.choice?.kind === 'player' && !used.has(r.choice.who.id)) used.set(r.choice.who.id, i) })
  const repeated = (r: Row, i: number) =>
    r.choice?.kind === 'player' && (inMatch.has(r.choice.who.id) || banned.includes(r.choice.who.id) || used.get(r.choice.who.id) !== i)
  const pending = rows?.filter((r) => !r.choice).length ?? 0
  const ready = rows?.filter((r, i) => r.choice && r.choice.kind !== 'skip' && !repeated(r, i)) ?? []

  async function add() {
    setBusy(true)
    try {
      await rpc('add_entries', {
        p_match: matchId,
        p_people: ready.map((r) => r.choice!.kind === 'player'
          ? { player_id: (r.choice as { who: Candidate }).who.id }
          : { name: r.name, stars: (r.choice as { stars: number }).stars, position: (r.choice as { position: Position }).position }),
      })
      await onDone()
      toast(ready.length === 1 ? '1 jogador entrou na lista.' : `${ready.length} jogadores entraram na lista.`)
      onClose()
    } catch (e) { oops(e); setBusy(false) }
  }

  if (!rows)
    return (
      <Sheet title="Adicionar jogadores" onClose={onClose}>
        <Field label="Cole a lista do WhatsApp ou digite os nomes" hint="Um por linha ou separados por vírgula. Vale nome ou usuário.">
          <textarea rows={8} value={text} onChange={(e) => setText(e.target.value)} placeholder={'1- Rafa\n2- Caio Bragança\n3- @duda.farias'} />
        </Field>
        <button className="btn go" disabled={busy || !text.trim()} onClick={() => void search()}>Procurar jogadores</button>
      </Sheet>
    )

  return (
    <Sheet title="Confira a lista" onClose={onClose}>
      <ol className="review">
        {rows.map((r, i) => {
          const c = r.choice
          return (
            <li key={i} className={c ? '' : 'todo'}>
              <div className="review-top">
                <strong>{r.name}</strong>
                {c && <button type="button" className="textlink" onClick={() => patch(i, { choice: null })}>Mudar</button>}
              </div>
              {c?.kind === 'player' && (
                <p className="found"><Disc name={c.who.name} tint="plain" />
                  <span>{c.who.name}<small>{banned.includes(c.who.id) ? 'Está de gancho e fica de fora' : repeated(r, i) ? 'Já está na lista' : `@${c.who.username}`}</small></span></p>
              )}
              {c?.kind === 'skip' && <p className="hint">Fica de fora.</p>}
              {c?.kind === 'guest' && (
                <div className="guest">
                  <label>Nível
                    <select value={c.stars} onChange={(e) => patch(i, { choice: { ...c, stars: Number(e.target.value) } })}>
                      {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n} de 5</option>)}
                    </select>
                  </label>
                  <label>Posição
                    <select value={c.position} onChange={(e) => patch(i, { choice: { ...c, position: e.target.value as Position } })}>
                      {POSITIONS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                    </select>
                  </label>
                </div>
              )}
              {!c && (
                <>
                  <p className="hint">{r.candidates.length ? 'Quem é?' : 'Não achei esse nome no cadastro.'}</p>
                  <div className="who">
                    {r.candidates.map((p) => (
                      <button type="button" key={p.id} onClick={() => patch(i, { choice: { kind: 'player', who: p } })}>
                        <span>{p.name}<small>{positionLabel(p.position)}</small></span><Stars value={p.stars} />
                      </button>
                    ))}
                  </div>
                  <form className="again" onSubmit={(e) => { e.preventDefault(); void retry(i) }}>
                    <input aria-label={`Procurar ${r.name} por outro nome`} placeholder="Outro nome ou usuário" value={r.query} onChange={(e) => patch(i, { query: e.target.value })} />
                    <button className="btn line small">Procurar</button>
                  </form>
                  <div className="either">
                    <button type="button" className="textlink" onClick={() => patch(i, { choice: { kind: 'guest', stars: 3, position: 'livre' } })}>Pôr como convidado</button>
                    <button type="button" className="textlink" onClick={() => patch(i, { choice: { kind: 'skip' } })}>Deixar de fora</button>
                  </div>
                </>
              )}
            </li>
          )
        })}
      </ol>
      <div className="sheet-foot">
        <button className="btn go" disabled={busy || pending > 0 || !ready.length} onClick={() => void add()}>
          {pending ? `Resolva ${pending} ${pending === 1 ? 'nome' : 'nomes'}` : `Adicionar ${ready.length}`}
        </button>
        <button type="button" className="textlink" onClick={() => setRows(null)}>Voltar ao texto</button>
      </div>
    </Sheet>
  )
}
