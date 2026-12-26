/** PDF mínimo: uma imagem JPEG por página A4. Evita carregar uma biblioteca inteira só para isto. */
export function makePdf(pages: { jpeg: Uint8Array; width: number; height: number }[]): Blob {
  const text = new TextEncoder()
  const parts: Uint8Array[] = []
  const at: number[] = []
  let size = 0
  const put = (x: string | Uint8Array) => {
    const b = typeof x === 'string' ? text.encode(x) : x
    parts.push(b)
    size += b.length
  }
  const obj = (n: number, body: () => void) => { at[n] = size; put(`${n} 0 obj\n`); body(); put('\nendobj\n') }
  const [W, H] = [595.28, 841.89]

  put('%PDF-1.4\n%\u00e2\u00e3\n')
  obj(1, () => put('<< /Type /Catalog /Pages 2 0 R >>'))
  obj(2, () => put(`<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] >>`))
  pages.forEach((p, i) => {
    const n = 3 + i * 3
    const draw = `q ${W} 0 0 ${H} 0 0 cm /Im Do Q`
    obj(n, () => put(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im ${n + 1} 0 R >> >> /Contents ${n + 2} 0 R >>`))
    obj(n + 1, () => {
      put(`<< /Type /XObject /Subtype /Image /Width ${p.width} /Height ${p.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream\n`)
      put(p.jpeg)
      put('\nendstream')
    })
    obj(n + 2, () => put(`<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`))
  })
  const start = size
  const count = 3 + pages.length * 3
  put(`xref\n0 ${count}\n0000000000 65535 f \n`)
  for (let i = 1; i < count; i++) put(`${String(at[i]).padStart(10, '0')} 00000 n \n`)
  put(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`)
  return new Blob(parts as BlobPart[], { type: 'application/pdf' })
}
