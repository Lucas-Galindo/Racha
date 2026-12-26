import { useState } from 'react'
import { rpc } from '../lib/backend'
import { money, when } from '../lib/format'
import type { Match, Payment } from '../lib/types'
import { duesText } from '../lib/whatsapp'
import { copy, oops, Sheet } from './bits'
import { proofFile } from './photos'

type Act = (work: () => Promise<unknown>, done?: string) => Promise<boolean>
type Open = null | 'pay' | 'list' | { title: string; src: string }

/** Vence no fim do dia seguinte ao jogo, junto com o PIN. */
const dueDay = (m: Match) => when(new Date(new Date(m.pin_expires_at).getTime() - 1).toISOString())
const isLate = (m: Match) => new Date(m.pin_expires_at) <= new Date()

/** O navegador não abre PDF em link "data:", então vira um endereço temporário. */
const pdfUrl = (data: string) =>
  URL.createObjectURL(new Blob([Uint8Array.from(atob(data.split(',')[1]), (c) => c.charCodeAt(0))], { type: 'application/pdf' }))

export function Payments({ m, busy, act }: { m: Match; busy: boolean; act: Act }) {
  const [open, setOpen] = useState<Open>(null)
  if (m.share_cents === undefined) // banco sem a migração 0006
    return m.is_creator && m.total_cents ? <p className="hint">Campo: {money(m.total_cents)}. Só quem organiza vê esse valor por enquanto.</p> : null

  const share = m.share_cents
  const playing = m.entries.filter((e) => e.playing)
  const mine = playing.find((e) => e.id === m.my_entry)
  const outside = (m.payments ?? []).filter((p) => m.cancelled || !playing.some((e) => e.id === p.entry_id))
  const waiting = (m.payments ?? []).filter((p) => p.status === 'sent' && !outside.includes(p)).length

  async function see(p: Payment) {
    try {
      const data = await rpc<string | null>('get_proof', { p_match: m.id, p_payment: p.id })
      if (!data) throw new Error('Esse comprovante foi trocado. Tente de novo.')
      setOpen({ title: `Comprovante de ${p.name}`, src: data.startsWith('data:application/pdf') ? pdfUrl(data) : data })
    } catch (e) { oops(e) }
  }
  const settle = (entry: string, action: string, done?: string) => act(() => rpc('settle', { p_match: m.id, p_entry: entry, p_action: action }), done)

  const refunds = outside.length > 0 && (
    <>
      <h3>{m.cancelled ? 'Pagaram a partida cancelada' : 'Pagaram e estão fora do jogo'}</h3>
      <ul className="dues">
        {outside.map((p) => (
          <li key={p.id}><span><strong>{p.name}</strong><small>{p.status === 'confirmed' ? `Pagou ${money(p.amount_cents)}` : `Disse que pagou ${money(p.amount_cents)}`}</small></span>
            <div>{p.proof && <button className="textlink" onClick={() => void see(p)}>Comprovante</button>}
              <button className="mini" disabled={busy} onClick={() => void act(() => rpc('refund', { p_match: m.id, p_payment: p.id }), 'Registro encerrado.')}>Já devolvi</button></div></li>
        ))}
      </ul>
    </>
  )

  if (m.cancelled) return refunds ? <section>{refunds}{viewer()}</section> : null

  function viewer() {
    if (!open || typeof open !== 'object') return null
    const pdf = open.src.startsWith('blob:')
    const close = () => { if (pdf) URL.revokeObjectURL(open.src); setOpen(m.cancelled ? null : 'list') }
    return (
      <Sheet title={open.title} onClose={close}>
        {pdf ? <a className="btn go" href={open.src} target="_blank" rel="noreferrer">Abrir o PDF</a> : <img className="proof" src={open.src} alt={open.title} />}
        <button className="textlink" onClick={close}>Voltar aos pagamentos</button>
      </Sheet>
    )
  }

  // ---- quem organiza
  const changed = share && m.share_now && m.share_now !== share
  const got = playing.reduce((s, e) => s + (m.payments?.find((p) => p.entry_id === e.id && p.status === 'confirmed')?.amount_cents ?? 0), 0)
  const order = { sent: 0, refused: 1, none: 1, confirmed: 2 }
  const rows = playing.map((e) => ({ e, p: m.payments?.find((p) => p.entry_id === e.id) }))
    .sort((a, b) => order[a.p?.status ?? 'none'] - order[b.p?.status ?? 'none'])
  const unpaid = rows.filter((r) => (!r.p || r.p.status === 'refused') && r.e.name !== m.creator_name).map((r) => r.e.name)

  const boss = m.is_creator && (
    <section className="fee">
      <h2>Pagamentos</h2>
      {!share ? (!m.total_cents ? <p className="hint">Escreva o valor do campo em Editar partida para dividir entre quem joga.</p>
        : !m.share_now ? <p className="hint">Campo: {money(m.total_cents)}. O app divide quando a lista chegar a 12.</p>
        : <>
          <p>{money(m.total_cents)} divididos por {playing.length} dão <strong>{money(m.share_now)}</strong> para cada um. Por enquanto, só quem organiza vê.</p>
          <button className="btn dark" disabled={busy} onClick={() => void act(() => rpc('set_share', { p_match: m.id, p_on: true }), 'Valor liberado para o grupo.')}>Liberar o valor</button>
        </>) : (
        <>
          <p className="fee-now"><b>{money(share)}</b><span>por pessoa</span></p>
          <div className="meter" role="img" aria-label={`${m.paid} de ${playing.length} pagaram`}><i style={{ width: `${(100 * (m.paid ?? 0)) / Math.max(1, playing.length)}%` }} /></div>
          <p><strong>{m.paid} de {playing.length}</strong> pagaram. Entraram {money(got)} de {money(m.total_cents ?? 0)}.</p>
          {changed && (
            <div className="alert">
              <p>A lista ou o valor do campo mudou. Agora daria <strong>{money(m.share_now!)}</strong> por pessoa.</p>
              <button className="btn dark" disabled={busy} onClick={() => void act(() => rpc('set_share', { p_match: m.id, p_on: true }), 'Valor recalculado.')}>Recalcular</button>
            </div>
          )}
          <button className={`btn ${waiting ? 'go' : 'dark'}`} onClick={() => setOpen('list')}>{waiting ? `Conferir ${waiting} ${waiting === 1 ? 'pagamento' : 'pagamentos'}` : 'Ver quem pagou'}</button>
          {unpaid.length > 0 && <button className="textlink" onClick={() => void copy(duesText(m, unpaid, location.origin), 'Cobrança copiada. É só colar no grupo.')}>Copiar cobrança para o grupo</button>}
          {!m.payments?.length && <button className="textlink" disabled={busy} onClick={() => void act(() => rpc('set_share', { p_match: m.id, p_on: false }), 'Valor escondido.')}>Esconder o valor</button>}
        </>
      )}
      {!share && refunds}
    </section>
  )

  // ---- quem joga (o criador recebe, então não avisa a si mesmo)
  const paid = m.my_payment
  const me = share && !m.is_owner && (mine ? (
    <section className="fee">
      <h2>Sua parte</h2>
      <p className="fee-now"><b>{money(paid?.status === 'confirmed' || paid?.status === 'sent' ? paid.amount_cents : share)}</b>
        <span className={paid?.status === 'confirmed' ? 'ok' : ''}>{paid?.status === 'confirmed' ? 'Pago' : paid?.status === 'sent' ? 'Em conferência' : isLate(m) ? 'Atrasado' : 'Falta pagar'}</span></p>
      {paid?.status === 'refused' && <p className="alert">Quem organiza não achou o seu pagamento. Confira e envie de novo, de preferência com o comprovante.</p>}
      {(paid?.status === 'confirmed' || paid?.status === 'sent') && paid.amount_cents < share && <p className="hint">O valor mudou para {money(share)} depois do seu pagamento. Combine a diferença com {m.creator_name}.</p>}
      {paid?.status === 'sent' ? <>
        <p className="hint">{paid.proof ? 'Comprovante enviado. ' : ''}Agora é só esperar {m.creator_name} confirmar.</p>
        <button className="textlink" onClick={() => setOpen('pay')}>{paid.proof ? 'Trocar o comprovante' : 'Mandar um comprovante'}</button>
        <button className="textlink" disabled={busy} onClick={() => void act(() => rpc('unpay', { p_match: m.id }), 'Aviso desfeito.')}>Foi engano, ainda não paguei</button>
      </> : paid?.status !== 'confirmed' && <>
        {m.pix_key && <div className="pix"><span>Chave Pix<b>{m.pix_key}</b></span><button className="mini" onClick={() => void copy(m.pix_key!, 'Chave Pix copiada.')}>Copiar</button></div>}
        <p className="hint">{isLate(m) ? `Era para pagar até ${dueDay(m).date}.` : `Pague até ${dueDay(m).weekday}, ${dueDay(m).date}.`}</p>
        <button className="btn go" onClick={() => setOpen('pay')}>Já paguei</button>
      </>}
      <p className="hint">{m.paid} de {playing.length} já pagaram.</p>
    </section>
  ) : m.my_entry && <p className="hint">O jogo ficou em {money(share)} por pessoa. Quem está na espera não paga.</p>)

  return (
    <>
      {me}
      {boss}
      {viewer()}
      {open === 'pay' && <PaySheet m={m} busy={busy} act={act} onClose={() => setOpen(null)} />}
      {open === 'list' && (
        <Sheet title="Quem pagou" onClose={() => setOpen(null)}>
          <ul className="dues">
            {rows.map(({ e, p }) => (
              <li key={e.id} className={p?.status}>
                <span><strong>{e.name}</strong><small>{!p ? (isLate(m) ? 'Atrasado' : 'Falta pagar')
                  : p.status === 'refused' ? 'Você não achou o pagamento'
                  : p.status === 'sent' ? `Disse que pagou ${money(p.amount_cents)}`
                  : `Pago, ${money(p.amount_cents)}${p.amount_cents < share! ? `, faltam ${money(share! - p.amount_cents)}` : ''}`}</small></span>
                <div>
                  {p?.proof && <button className="textlink" onClick={() => void see(p)}>Comprovante</button>}
                  {p?.status === 'sent' && <button className="textlink" disabled={busy} onClick={() => void settle(e.id, 'refuse')}>Não achei</button>}
                  {p?.status === 'confirmed' ? <button className="textlink" disabled={busy} onClick={() => void settle(e.id, 'undo')}>Desfazer</button>
                    : <button className="mini" disabled={busy} onClick={() => void settle(e.id, 'confirm')}>Recebi</button>}
                </div>
              </li>
            ))}
          </ul>
          {refunds}
          <button className="btn dark" onClick={() => setOpen(null)}>Pronto</button>
        </Sheet>
      )}
    </>
  )
}

function PaySheet({ m, busy, act, onClose }: { m: Match; busy: boolean; act: Act; onClose: () => void }) {
  const [file, setFile] = useState<{ name: string; data: string } | null>(null)
  const [error, setError] = useState('')
  return (
    <Sheet title="Avisar que pagou" onClose={onClose}>
      <p>O comprovante é opcional e ajuda a conferir mais rápido. Só quem organiza a partida vê.</p>
      <label className="btn line attach">
        {file ? 'Trocar o arquivo' : 'Anexar comprovante'}
        <input type="file" accept="image/*,application/pdf" onChange={async (e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (!f) return
          setError('')
          try { setFile({ name: f.name, data: await proofFile(f) }) } catch (x) { setFile(null); setError((x as Error).message) }
        }} />
      </label>
      {file && <p className="hint">Anexado: {file.name}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <button className="btn go" disabled={busy} onClick={async () => { if (await act(() => rpc('pay', { p_match: m.id, p_proof: file?.data ?? null }), 'Aviso enviado. Falta quem organiza confirmar.')) onClose() }}>{file ? 'Enviar com o comprovante' : 'Já paguei, sem comprovante'}</button>
    </Sheet>
  )
}
