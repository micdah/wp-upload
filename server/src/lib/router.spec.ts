import { once } from 'node:events'
import http, {
  createServer,
  type IncomingMessage,
  type Server,
} from 'node:http'
import { type AddressInfo, connect, type Socket } from 'node:net'
import { PassThrough, Readable } from 'node:stream'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { patchItem } from '../../../shared/routes/library.ts'
import { errorHandler } from '../middleware/errorHandler.ts'
import { LibraryError } from './library/errors.ts'
import { listenerFor } from './library/specSupport.ts'
import { addRoute, createRouter, type Router, streamAnswer } from './router.ts'

async function serve(
  router: Router,
): Promise<{ port: number; server: Server }> {
  router.onError(errorHandler)
  const server = createServer(listenerFor(router))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  onTestFinished(() => {
    server.closeAllConnections()
    server.close()
  })
  return { port: (server.address() as AddressInfo).port, server }
}

function answerTo(request: http.ClientRequest): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    request.once('response', resolve)
    request.once('error', reject)
  })
}

describe('an answer given before the body has arrived', () => {
  it('leaves the connection open for the rest of the body', async () => {
    const router = createRouter()
    router.post('/upload', () => {
      throw new LibraryError(409, 'plugin_incompatible', 'Update the plugin.')
    })
    const { port, server } = await serve(router)
    const answered = new Promise<Socket>((resolve) => {
      server.on('request', (incoming, outgoing) =>
        outgoing.once('close', () => resolve(incoming.socket)),
      )
    })
    vi.useFakeTimers({ toFake: ['setTimeout'] })
    onTestFinished(() => {
      vi.useRealTimers()
    })

    const request = http.request({ port, method: 'POST', path: '/upload' })
    request.write('first bytes')
    expect((await answerTo(request)).statusCode).toBe(409)

    // The adapter's own cleanup would end the connection after a delay.
    const socket = await answered
    await vi.advanceTimersByTimeAsync(60_000)
    expect(socket.writableEnded).toBe(false)
    await new Promise<void>((resolve) => request.end('the rest', resolve))
  })
})

describe('a refused JSON request', () => {
  const MAX_BYTES = 1024 * 1024

  async function serveJson() {
    const router = createRouter()
    addRoute(router, patchItem, (c) => c.json({}), { maxBodyBytes: MAX_BYTES })
    return serve(router)
  }

  it.each([
    ['too large', '/items/1', 'application/json', 3 * MAX_BYTES, 413],
    [
      'with an unknown parameter',
      '/items/1?x=1',
      'application/json',
      MAX_BYTES,
      400,
    ],
    ['with a bad id', '/items/abc', 'application/json', MAX_BYTES, 404],
    ['of another type', '/items/1', 'text/plain', MAX_BYTES, 400],
  ])(
    '%s leaves the connection usable',
    async (_name, path, type, size, status) => {
      const { port } = await serveJson()
      for (const length of [size, undefined]) {
        const agent = new http.Agent({ keepAlive: true, maxSockets: 1 })
        onTestFinished(() => agent.destroy())
        const reusable = once(agent, 'free')
        const refused = http.request({
          port,
          agent,
          path,
          method: 'PATCH',
          headers: {
            'Content-Type': type,
            // Without a length, Node sends the body in chunks.
            ...(length === undefined ? {} : { 'Content-Length': length }),
          },
        })
        refused.end(Buffer.alloc(size, ' '))
        const refusal = await answerTo(refused)
        expect(refusal.statusCode).toBe(status)
        refusal.resume()
        await reusable

        const next = http.get({ port, agent, path: '/nothing-here' })
        const answer = await answerTo(next)
        expect(answer.resume().statusCode).toBe(404)
        expect(next.reusedSocket).toBe(true)
      }
    },
  )

  it('is not logged when the client goes away part-way', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { port, server } = await serveJson()
    const closed = new Promise((resolve) => {
      server.on('request', (_incoming, outgoing) =>
        outgoing.once('close', resolve),
      )
    })
    const request = http.request({ port, method: 'PATCH', path: '/items/1' })
    request.on('error', () => {})
    request.write('{"alt":')
    server.once('request', () => request.destroy())
    await closed
    await new Promise((resolve) => setImmediate(resolve))
    expect(consoleError).not.toHaveBeenCalled()
  })
})

it('takes a JSON body sent to a URL with credentials', async () => {
  const router = createRouter()
  addRoute(router, patchItem, (c) => c.json({}))
  const { port } = await serve(router)
  const request = http.request({
    port,
    method: 'PATCH',
    path: 'http://user:secret@localhost/items/1',
    headers: { 'Content-Type': 'application/json' },
  })
  request.end('{"alt":""}')
  expect((await answerTo(request)).resume().statusCode).toBe(200)
})

it('answers a request without a Host header, as simple health probes send', async () => {
  const router = createRouter()
  router.get('/healthz', (c) => c.text('ok'))
  const { port } = await serve(router)
  const socket = connect(port, '127.0.0.1')
  socket.end('GET /healthz HTTP/1.0\r\n\r\n')
  let answer = ''
  for await (const chunk of socket) answer += chunk
  expect(answer).toMatch(/^HTTP\/1\.1 200/)
})

describe('streamAnswer', () => {
  function routerStreaming(stream: Readable) {
    const router = createRouter()
    router.get('/file', (c) =>
      streamAnswer(c, stream, { 'Content-Length': '10' }),
    )
    return router
  }

  it('cuts the connection when the stream fails part-way', async () => {
    const stream = new PassThrough()
    const { port } = await serve(routerStreaming(stream))
    const request = http.get({ port, path: '/file' })
    stream.write('12345')
    const response = await answerTo(request)
    const received = new Promise((resolve) => {
      response.once('error', resolve)
      response.once('end', () => resolve('complete'))
    })
    response.once('data', () => stream.destroy(new Error('upstream died')))
    expect(await received).toMatchObject({ code: 'ECONNRESET' })
  })

  it('closes the stream when the client goes away', async () => {
    const stream = new PassThrough()
    const { port } = await serve(routerStreaming(stream))
    const request = http.get({ port, path: '/file' })
    stream.write('12345')
    const response = await answerTo(request)
    const closed = new Promise((resolve) => stream.once('close', resolve))
    response.once('data', () => response.destroy())
    await closed
    expect(stream.destroyed).toBe(true)
  })

  it('sends a HEAD the headers only, and closes the stream', async () => {
    const stream = Readable.from(['1234567890'])
    const { port } = await serve(routerStreaming(stream))
    const request = http.request({ port, path: '/file', method: 'HEAD' })
    request.end()
    const response = await answerTo(request)
    expect(response.headers['content-length']).toBe('10')
    expect(stream.destroyed).toBe(true)
  })
})
