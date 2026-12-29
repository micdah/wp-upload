// Turns a schema's rejection of a request into the `invalid_request` answer:
// the parameter or field at fault, and a message naming it.

import type { z } from '@hono/zod-openapi'

type Issue = z.core.$ZodIssue

export interface RequestIssue {
  /** e.g. `sort`, `items[0].set.alt`; `body` for the body as a whole */
  param: string
  message: string
}

/** What a name the schema doesn't know is called in the message. */
export type UnknownName = 'parameter' | 'field'

export function requestIssue(
  error: z.core.$ZodError,
  input: unknown,
  unknownName: UnknownName,
): RequestIssue {
  const issue = resolveUnion(firstOf(error.issues), input)
  if (issue.code === 'unrecognized_keys') {
    const key = issue.keys[0] ?? ''
    return {
      param: paramName([...issue.path, key]),
      message:
        unknownName === 'parameter'
          ? `Unknown parameter "${key}".`
          : `Unknown field: ${key}.`,
    }
  }
  const param = paramName(withoutEntry(issue))
  return { param, message: `${param}: ${issue.message}` }
}

/** The first issue, but a misspelt top-level name before what it leaves missing. */
function firstOf(issues: readonly Issue[]): Issue {
  const unknownKey = issues.find(
    (issue) => issue.code === 'unrecognized_keys' && issue.path.length === 0,
  )
  return unknownKey ?? (issues[0] as Issue)
}

/**
 * The issue within the union member the input was meant for: the one that
 * knows most of its keys. On a tie the last that knows any, else the first.
 */
function resolveUnion(issue: Issue, input: unknown): Issue {
  if (issue.code !== 'invalid_union' || issue.errors.length === 0) return issue
  const value = valueAt(input, issue.path)
  const keyCount =
    value !== null && typeof value === 'object' ? Object.keys(value).length : 0
  let best = issue.errors[0] as Issue[]
  let bestKnown = 0
  for (const member of issue.errors) {
    const known = keyCount - unknownKeyCount(member)
    if (known > 0 && known >= bestKnown) {
      best = member
      bestKnown = known
    }
  }
  const inner = firstOf(best)
  return resolveUnion({ ...inner, path: [...issue.path, ...inner.path] }, input)
}

function unknownKeyCount(issues: readonly Issue[]): number {
  return issues.reduce(
    (total, issue) =>
      issue.code === 'unrecognized_keys' && issue.path.length === 0
        ? total + issue.keys.length
        : total,
    0,
  )
}

function valueAt(input: unknown, path: readonly PropertyKey[]): unknown {
  return path.reduce<unknown>(
    (value, key) => (value as Record<PropertyKey, unknown> | null)?.[key],
    input,
  )
}

/** A bad entry of a list of ids is reported as the list; an object by its index. */
function withoutEntry(issue: Issue): readonly PropertyKey[] {
  const isEntry = typeof issue.path.at(-1) === 'number'
  const expectsObject =
    issue.code === 'invalid_type' && issue.expected === 'object'
  return isEntry && !expectsObject ? issue.path.slice(0, -1) : issue.path
}

function paramName(path: readonly PropertyKey[]): string {
  if (path.length === 0) return 'body'
  return path.reduce<string>((name, key) => {
    if (typeof key === 'number') return `${name}[${key}]`
    return name === '' ? String(key) : `${name}.${String(key)}`
  }, '')
}
