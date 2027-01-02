import { z } from '@hono/zod-openapi'
import { describe, expect, it } from 'vitest'
import {
  idArray,
  idListParam,
  jobIdListParam,
  line,
  optionalParam,
  text,
} from './primitives.ts'

describe('texts', () => {
  it('counts characters, not UTF-16 units', () => {
    expect(text(2).safeParse('😀😀').success).toBe(true)
    expect(text(2).safeParse('😀😀😀').success).toBe(false)
  })

  it('collapses the whitespace of a line before checking its length', () => {
    expect(line(3).parse('  a \n b ')).toBe('a b')
    expect(line(3).safeParse('   ').success).toBe(false)
  })
})

describe('id lists', () => {
  it('drop duplicates before counting, and keep the order', () => {
    expect(idArray(2).parse([7, 7, 3])).toEqual([7, 3])
    expect(idListParam(2).parse('7, 7,3')).toEqual([7, 3])
    expect(jobIdListParam(2).parse('b,b,a')).toEqual(['b', 'a'])
    expect(idArray(2).safeParse([1, 2, 3]).success).toBe(false)
  })

  it.each(['', '0', '-1', '1.5', '01', '1,,2', '9007199254740993'])(
    'refuse %j in a query',
    (value) => {
      expect(idListParam(5).safeParse(value).success).toBe(false)
    },
  )

  it('take only numbers in a body', () => {
    expect(idArray(5).safeParse(['12']).success).toBe(false)
  })
})

describe('optionalParam', () => {
  const schema = z.strictObject({ sort: optionalParam(z.enum(['a', 'b'])) })

  it('treats an empty value as absent', () => {
    expect(schema.parse({ sort: '' }).sort).toBeUndefined()
    expect(schema.parse({}).sort).toBeUndefined()
    expect(schema.parse({ sort: 'b' }).sort).toBe('b')
  })

  it('refuses a repeated parameter', () => {
    expect(schema.safeParse({ sort: ['a', 'b'] }).success).toBe(false)
  })
})
