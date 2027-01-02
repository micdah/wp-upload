// A library request checked against the server's contract at compile time: the
// path must be one of the route's, and the query, body and answer have the
// types its schemas give them (ADR 0023). Only the types are imported, so no
// schema reaches the bundle.

import type {
  LibraryRoute,
  ParsedParams,
  ParsedQuery,
  RequestBody,
  ResponseBody,
} from '../../../../../shared/routes/types'
import { type HttpMethod, type RequestOptions, request } from './http'

type Method = Lowercase<HttpMethod>
type WithoutSlash<Path> = Path extends `/${infer Rest}` ? Rest : never
/** Without the leading slash, like every URL the client uses. */
type PathOf<M extends Method> = WithoutSlash<
  Extract<LibraryRoute, { method: M }>['path']
>
type RouteTable = {
  [R in LibraryRoute as `${R['method']} ${WithoutSlash<R['path']>}`]: R
}
type RouteOf<M extends Method, P extends string> = RouteTable[`${M} ${P}` &
  keyof RouteTable]

/** The transport writes lists with commas, and leaves null and undefined out. */
type QueryValueOf<T> = undefined extends T
  ? AsReadonly<NonNullable<T>> | null | undefined
  : AsReadonly<T>
type AsReadonly<T> = T extends readonly (infer Entry)[] ? readonly Entry[] : T

/** A route's query parameters as `call` takes them. */
export type QueryOf<R extends LibraryRoute> = {
  [Name in keyof ParsedQuery<R>]: QueryValueOf<ParsedQuery<R>[Name]>
}

/** The keys of every member of a union. */
type KeysOf<T> = T extends unknown ? keyof T : never

/** A part of the input: required when the route declares anything in it. */
type Part<Name extends string, Declared, Input = Declared> = [
  Declared,
] extends [never]
  ? unknown
  : string extends KeysOf<Declared>
    ? { [K in Name]?: Declared }
    : [KeysOf<Declared>] extends [never]
      ? unknown
      : { [K in Name]: Input }

type InputOf<R extends LibraryRoute> = Part<'params', ParsedParams<R>> &
  Part<'query', ParsedQuery<R>, QueryOf<R>> &
  Part<'body', RequestBody<R>>

export interface CallOptions {
  signal?: AbortSignal
}

/** Sends a request to one of the contract's routes and returns its answer. */
export async function call<M extends Method, P extends PathOf<M>>(
  method: M,
  path: P,
  input: NoInfer<InputOf<RouteOf<M, P>>>,
  { signal }: CallOptions = {},
  transport: Pick<RequestOptions, 'probe' | 'expect'> = {},
): Promise<ResponseBody<RouteOf<M, P>>> {
  const {
    params = {},
    query,
    body,
  } = input as {
    params?: Record<string, string | number>
    query?: RequestOptions['query']
    body?: unknown
  }
  const { data } = await request<ResponseBody<RouteOf<M, P>>>(
    method.toUpperCase() as HttpMethod,
    path.replace(/\{(\w+)\}/g, (_match, name: string) =>
      encodeURIComponent(String(params[name])),
    ),
    { ...transport, signal, query, body },
  )
  return data
}
