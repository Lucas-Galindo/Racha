import { useEffect, useState } from 'react'
import { toInput } from '../lib/format'
import { makePdf } from '../lib/pdf'
import { drawReceipt, jpeg } from '../lib/receipt'
import type { Match } from '../lib/types'
import { oops } from './bits'

/** A prévia e o PDF saem do mesmo desenho. */
export function Receipt({ m }: { m: Match }) {
  const [shots, setShots] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  // Só redesenha quando muda algo que aparece no papel.
  const key = JSON.stringify([m.rounds?.filter((r) => r.ended), m.stats, m.entries.map((e) => [e.name, e.playing]), m.place, m.starts_at, m.field_number, m.goal_limit])
  const some = m.rounds?.some((r) => r.ended)

  useEffect(() => {
    if (!some) return
    let live = true
    let urls: string[] = []
    drawReceipt(m)
      .then((pages) => Promise.all(pages.map(jpeg)))
      .then((blobs) => {
        if (!live) return
        urls = blobs.map((b) => URL.createObjectURL(b))
        setShots(urls)
      })
      .catch(oops)
    return () => { live = false; setTimeout(() => urls.forEach((u) => URL.revokeObjectURL(u)), 2000) }
    // eslint-disable-next-line
  }, [key])

  if (!some) return null

  const name = `racha-${toInput(m.starts_at).slice(0, 10).split('-').reverse().join('-')}.pdf`
  async function build() {
    const pages = await drawReceipt(m)
    return makePdf(await Promise.all(pages.map(async (p) => ({ jpeg: new Uint8Array(await (await jpeg(p)).arrayBuffer()), width: p.width, height: p.height }))))
  }
  async function download() {
    setBusy(true)
    try {
      const url = URL.createObjectURL(await build())
      const a = Object.assign(document.createElement('a'), { href: url, download: name })
      document.body.append(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 60000)
    } catch (e) { oops(e) }
    setBusy(false)
  }
  async function share() {
    setBusy(true)
    try {
      await navigator.share({ files: [new File([await build()], name, { type: 'application/pdf' })], title: 'Comprovante do jogo' })
    } catch (e) {
      if ((e as Error).name !== 'AbortError') oops(e)
    }
    setBusy(false)
  }
  const canShare = !!navigator.canShare?.({ files: [new File([''], name, { type: 'application/pdf' })] })

  return (
    <section className="receipt" id="comprovante">
      <div className="receipt-head">
        <h2>Comprovante do jogo</h2>
        <p>{m.over ? 'Atualiza sozinho quando alguém preenche ou corrige um número.' : 'Prévia. Fica completo quando o jogo acabar.'}</p>
        <div className="pair">
          <button className="btn go" disabled={busy} onClick={() => void download()}>Baixar PDF</button>
          {canShare && <button className="btn light" disabled={busy} onClick={() => void share()}>Compartilhar</button>}
        </div>
      </div>
      <div className="receipt-pages" tabIndex={0} aria-label="Páginas do comprovante">
        {shots.map((s, i) => <img key={s} src={s} width={1080} height={1528} alt={i ? `Página ${i + 1}: placar de cada rodada` : 'Página 1: resumo do jogo e melhores jogadores. Os mesmos dados estão nas tabelas acima.'} />)}
      </div>
    </section>
  )
}
