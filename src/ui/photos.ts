import { useEffect, useState } from 'react'
import { rpc } from '../lib/backend'

const cache = new Map<string, string>()
const key = (id: string, version: number) => `${id}:${version}`

/** Busca só as fotos que mudaram, para a lista não pesar a cada atualização. */
export function usePhotos(people: { player_id: string | null; photo_version: number }[]) {
  const [, redraw] = useState(0)
  const missing = people.filter((p) => p.player_id && p.photo_version && !cache.has(key(p.player_id, p.photo_version)))
  const wanted = missing.map((p) => key(p.player_id!, p.photo_version)).join()
  useEffect(() => {
    if (!missing.length) return
    let live = true
    rpc<Record<string, string>>('get_photos', { p_ids: missing.map((p) => p.player_id) })
      .then((got) => {
        for (const p of missing) cache.set(key(p.player_id!, p.photo_version), got[p.player_id!] ?? '')
        if (live) redraw((n) => n + 1)
      })
      .catch(() => {})
    return () => void (live = false)
    // eslint-disable-next-line
  }, [wanted])
  return (p: { player_id: string | null; photo_version: number }) =>
    (p.player_id && cache.get(key(p.player_id, p.photo_version))) || undefined
}

/** Recorta no centro e reduz a foto antes de enviar. Também descarta o GPS da imagem. */
export async function squarePhoto(file: File): Promise<string> {
  const img = await createImageBitmap(file).catch(() => {
    throw new Error('Não consegui abrir essa imagem. Tente uma foto JPG ou PNG.')
  })
  const side = Math.min(img.width, img.height)
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 240
  canvas.getContext('2d')!.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, 240, 240)
  return canvas.toDataURL('image/jpeg', 0.8)
}
