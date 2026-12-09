import { describe, expect, it } from 'vitest'
import type { EditRequest } from '../../../../../shared/library-api'
import { renderEditedImage } from './render'

// Pixels in, pixels out: a red|blue image through the mock's edit drawing.

const RED = 'r'
const BLUE = 'b'

/** A PNG of red and blue columns: `width` wide, red in the left half. */
async function redBlue(width = 2, height = 1): Promise<Blob> {
  const canvas = new OffscreenCanvas(width, height)
  const context = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D
  context.fillStyle = '#f00'
  context.fillRect(0, 0, width / 2, height)
  context.fillStyle = '#00f'
  context.fillRect(width / 2, 0, width / 2, height)
  return canvas.convertToBlob({ type: 'image/png' })
}

/** The image's pixels, row by row, as `r`/`b`. */
async function pixels(blob: Blob): Promise<string[]> {
  const bitmap = await createImageBitmap(blob)
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
  const context = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D
  context.drawImage(bitmap, 0, 0)
  const { data } = context.getImageData(0, 0, bitmap.width, bitmap.height)
  const rows: string[] = []
  for (let y = 0; y < bitmap.height; y++) {
    let row = ''
    for (let x = 0; x < bitmap.width; x++) {
      const index = (y * bitmap.width + x) * 4
      row += (data[index] ?? 0) > (data[index + 2] ?? 0) ? RED : BLUE
    }
    rows.push(row)
  }
  return rows
}

async function render(
  request: Pick<EditRequest, 'ops' | 'scale'>,
  source?: Blob,
): Promise<string[]> {
  const out = await renderEditedImage(
    source ?? (await redBlue()),
    request,
    'image/png',
  )
  return pixels(out)
}

describe('renderEditedImage', () => {
  it('rotates clockwise and flips', async () => {
    expect(await render({ ops: [{ op: 'rotate', angle: 90 }] })).toEqual([
      'r',
      'b',
    ])
    expect(await render({ ops: [{ op: 'rotate', angle: 270 }] })).toEqual([
      'b',
      'r',
    ])
    expect(await render({ ops: [{ op: 'rotate', angle: 180 }] })).toEqual([
      'br',
    ])
    expect(await render({ ops: [{ op: 'flipH' }] })).toEqual(['br'])
    expect(
      await render({ ops: [{ op: 'flipV' }] }, await redBlue(2, 2)),
    ).toEqual(['rb', 'rb'])
  })

  it('crops in the rotated image, then scales', async () => {
    const turnedCrop = await render({
      ops: [
        { op: 'rotate', angle: 90 },
        { op: 'crop', x: 0, y: 1, width: 1, height: 1 },
      ],
    })
    expect(turnedCrop).toEqual(['b'])
    const scaled = await render(
      { ops: [], scale: { width: 4, height: 2 } },
      await redBlue(8, 4),
    )
    expect(scaled).toEqual(['rrbb', 'rrbb'])
  })

  it('keeps bytes it cannot decode', async () => {
    const junk = new Blob(['not an image'], { type: 'image/png' })
    const out = await renderEditedImage(
      junk,
      { ops: [{ op: 'flipH' }] },
      'image/png',
    )
    expect(out).toBe(junk)
  })
})
