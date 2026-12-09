// Applies an image edit (rotate/flip → crop → scale, server-api.md §7.11) to
// an uploaded file's bytes, so an edited upload looks edited in the mock.
// Browser only (createImageBitmap, OffscreenCanvas); elsewhere, and for a
// file the browser can't decode, the bytes stay as they are.

import type { EditOp, EditRequest } from '../../../../../shared/library-api.ts'

export type RenderImage = (
  source: Blob,
  request: Pick<EditRequest, 'ops' | 'scale'>,
  mime: string,
) => Promise<Blob>

type Surface = ImageBitmap | OffscreenCanvas

/** What OffscreenCanvas can encode; others (GIF) become PNG. */
const ENCODABLE = new Set(['image/jpeg', 'image/png', 'image/webp'])

function canRender(): boolean {
  return (
    typeof createImageBitmap === 'function' &&
    typeof OffscreenCanvas === 'function'
  )
}

function paint(
  width: number,
  height: number,
  draw: (context: OffscreenCanvasRenderingContext2D) => void,
): OffscreenCanvas {
  const canvas = new OffscreenCanvas(width, height)
  const context = canvas.getContext('2d')
  if (!context) {
    throw new Error('No 2D context')
  }
  context.imageSmoothingQuality = 'high'
  draw(context)
  return canvas
}

function applyOp(surface: Surface, op: EditOp): OffscreenCanvas {
  const { width, height } = surface
  switch (op.op) {
    case 'rotate': {
      const turned = op.angle !== 180
      const [w, h] = turned ? [height, width] : [width, height]
      return paint(w, h, (context) => {
        context.translate(w / 2, h / 2)
        context.rotate((op.angle * Math.PI) / 180)
        context.drawImage(surface, -width / 2, -height / 2)
      })
    }
    case 'flipH':
      return paint(width, height, (context) => {
        context.translate(width, 0)
        context.scale(-1, 1)
        context.drawImage(surface, 0, 0)
      })
    case 'flipV':
      return paint(width, height, (context) => {
        context.translate(0, height)
        context.scale(1, -1)
        context.drawImage(surface, 0, 0)
      })
    case 'crop':
      return paint(op.width, op.height, (context) => {
        context.drawImage(
          surface,
          op.x,
          op.y,
          op.width,
          op.height,
          0,
          0,
          op.width,
          op.height,
        )
      })
  }
}

export const renderEditedImage: RenderImage = async (source, request, mime) => {
  if (!canRender()) {
    return source
  }
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(source)
  } catch {
    return source
  }
  try {
    let surface: Surface = bitmap
    for (const op of request.ops) {
      surface = applyOp(surface, op)
    }
    const scale = request.scale
    if (scale) {
      const from = surface
      surface = paint(scale.width, scale.height, (context) => {
        context.drawImage(from, 0, 0, scale.width, scale.height)
      })
    }
    if (!(surface instanceof OffscreenCanvas)) {
      return source
    }
    return await surface.convertToBlob({
      type: ENCODABLE.has(mime) ? mime : 'image/png',
      quality: 0.92,
    })
  } finally {
    bitmap.close()
  }
}
