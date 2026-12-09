// An upload log for checking uploads on a real device (mock build only):
// open the mock with `?mock-uploadlog` and a panel in the top-right corner
// lists the last multipart requests the mock received (multipart.ts): the
// route, the content type, the body's size, how it was read (the mock's own
// parser, the browser's formData(), or not at all) and the files it held,
// or the error. A screenshot of it tells "the body arrived empty" apart
// from "the browser could not parse it" (M4: every upload from an iPad
// failed as "not valid multipart data").
//
// Each record also says how the page sent the body: as bytes (the mock
// build's own send, multipartBytes.ts) or as FormData (any other sender).
//
// The records are kept whether or not the panel shows, for e2e tests
// (`__wpuMock.uploads()`). Plain DOM, outside React, like the key log.

export interface UploadRecord {
  at: number
  route: string
  contentType: string | null
  bytes: number
  /** how the page sent it: built in memory (multipartBytes.ts) or FormData */
  send: 'bytes' | 'form'
  /** the mock's parser read it, the browser's formData() did, or neither */
  path: 'parser' | 'formData' | 'failed'
  files: { name: string; size: number; type: string }[]
  /** why the parser (and, when failed, formData()) could not read it */
  error: string | null
}

const PARAM = 'mock-uploadlog'
const PANEL_ID = 'wpu-mock-upload-log'
const MAX_RECORDS = 12

const records: UploadRecord[] = []
let panel: HTMLElement | null = null

function size(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} kB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function describe(record: UploadRecord): string {
  const time = new Date(record.at).toISOString().slice(11, 19)
  const files = record.files
    .map((file) => `${file.name} (${size(file.size)}, ${file.type || '–'})`)
    .join(', ')
  return [
    `${time} ${record.route}: sent as ${record.send}, read by ${record.path}, ${size(record.bytes)}`,
    `  ${record.contentType ?? 'no content-type'}`,
    files ? `  ${files}` : null,
    record.error ? `  ${record.error}` : null,
  ]
    .filter((line) => line !== null)
    .join('\n')
}

function render(): void {
  if (!panel) return
  panel.textContent =
    records.length === 0
      ? 'upload log: no uploads yet'
      : ['upload log · newest first', ...records.map(describe)].join('\n')
}

export function recordUpload(record: UploadRecord): void {
  records.unshift(record)
  records.length = Math.min(records.length, MAX_RECORDS)
  if (record.path === 'failed') {
    console.warn('[mock] unreadable upload', record)
  }
  render()
}

/** The recorded uploads, newest first. */
export function uploadRecords(): UploadRecord[] {
  return records.map((record) => ({ ...record, files: [...record.files] }))
}

function createPanel(): HTMLElement {
  const element = document.createElement('div')
  element.id = PANEL_ID
  // The slice's axe checks skip the mock's own dev UI.
  element.dataset.mockDevtools = ''
  element.setAttribute('aria-hidden', 'true')
  Object.assign(element.style, {
    position: 'fixed',
    right: '8px',
    top: '64px',
    zIndex: '2147483646',
    maxWidth: 'min(520px, calc(100vw - 16px))',
    maxHeight: 'calc(100vh - 160px)',
    overflow: 'hidden',
    padding: '6px 8px',
    borderRadius: '6px',
    font: '11px/1.4 ui-monospace, monospace',
    color: '#ffffff',
    background: 'rgba(17, 24, 39, 0.85)',
    pointerEvents: 'none',
    whiteSpace: 'pre-wrap',
    overflowWrap: 'anywhere',
  })
  document.body.append(element)
  return element
}

/** Shows the upload log when the page was opened with `?mock-uploadlog`. */
export function installUploadLogIfRequested(): void {
  if (!new URLSearchParams(window.location.search).has(PARAM)) {
    return
  }
  panel = createPanel()
  render()
}
