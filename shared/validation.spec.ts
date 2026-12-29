import { describe, expect, it } from 'vitest'
import * as S from './schemas/index.ts'
import type { z } from './schemas/primitives.ts'
import { requestIssue, type UnknownName } from './validation.ts'

function issueOf(
  schema: z.ZodType,
  input: unknown,
  unknownName: UnknownName = 'field',
) {
  const result = schema.safeParse(input)
  if (result.success) throw new Error('The input was accepted.')
  return requestIssue(result.error, input, unknownName)
}

describe('requestIssue', () => {
  it('names the field and says what is wrong with it', () => {
    expect(
      issueOf(S.FolderCreateRequestSchema, { name: ' ', parent: 0 }),
    ).toEqual({ param: 'name', message: 'name: must not be empty.' })
  })

  it('calls the body as a whole "body"', () => {
    expect(issueOf(S.NonEmptyItemPatchSchema, {}).param).toBe('body')
    expect(issueOf(S.NonEmptyItemPatchSchema, [1]).param).toBe('body')
  })

  it('names an unknown parameter or field, before what it leaves missing', () => {
    expect(issueOf(S.ItemsParamsSchema, { id: '1' }, 'parameter')).toEqual({
      param: 'id',
      message: 'Unknown parameter "id".',
    })
    expect(issueOf(S.DeleteRequestSchema, { id: 1 })).toEqual({
      param: 'id',
      message: 'Unknown field: id.',
    })
  })

  it('reports a bad entry of an id list as the list', () => {
    expect(issueOf(S.UsageRequestSchema, { ids: [1, 0] }).param).toBe('ids')
    expect(issueOf(S.UsageParamsSchema, { ids: '1,x' }).param).toBe('ids')
  })

  it('gives the path into nested objects and lists', () => {
    const edit = {
      ops: [{ op: 'crop', x: 0, y: 0, width: 0, height: 1 }],
      applyTo: 'all',
      expectedModified: '2026-11-22T10:15:00Z',
    }
    expect(issueOf(S.EditRequestSchema, edit).param).toBe('ops[0].width')
    expect(issueOf(S.EditRequestSchema, { ...edit, ops: [3] }).param).toBe(
      'ops[0]',
    )
  })

  it.each([
    ['neither form', {}, 'ids'],
    ['the form with ids', { ids: [1], set: { alt: 5 } }, 'set.alt'],
    ['the form with items', { items: [{ id: 0, set: {} }] }, 'items[0].id'],
    ['both forms', { items: [{ id: 1, set: { alt: '' } }], ids: [1] }, 'ids'],
  ])('reports a union by the form that was meant: %s', (_name, body, param) => {
    expect(issueOf(S.BatchRequestSchema, body).param).toBe(param)
  })
})
