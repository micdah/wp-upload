import type { TLSSocket } from 'node:tls'
import type { Context } from 'hono'
import proxyaddr from 'proxy-addr'
import type { AppEnv } from '../lib/router.ts'
import { env, type TrustProxy } from './env.ts'

// Who sent a request, and over what, behind the reverse proxies TRUST_PROXY
// names. The headers proxies add count only as far as the proxies are trusted.

type Trust = (address: string, hop: number) => boolean

let compiled: { setting: TrustProxy; trust: Trust } | null = null

function trustedProxies(): Trust {
  const setting = env.trustProxy
  if (compiled?.setting !== setting) {
    compiled = { setting, trust: compileTrust(setting) }
  }
  return compiled.trust
}

function compileTrust(setting: TrustProxy): Trust {
  if (typeof setting === 'boolean') return () => setting
  if (typeof setting === 'number') return (_address, hop) => hop < setting
  return proxyaddr.compile(setting)
}

/** The client's address, which the login lockout is keyed on. */
export function clientAddress(c: Context<AppEnv>): string {
  return proxyaddr(c.env.incoming, trustedProxies()) ?? 'unknown'
}

/** Whether the client's own connection is HTTPS. */
export function isSecure(c: Context<AppEnv>): boolean {
  const { socket } = c.env.incoming
  const encrypted = (socket as Partial<TLSSocket>).encrypted === true
  if (!trustedProxies()(socket.remoteAddress ?? '', 0)) return encrypted
  const forwarded = c.req.header('X-Forwarded-Proto')
  if (forwarded === undefined) return encrypted
  return forwarded.split(',')[0]?.trim() === 'https'
}
