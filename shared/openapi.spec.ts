import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import { openApiDocument, openApiFile, openApiJson } from './openapi.ts'

describe('the OpenAPI document', () => {
  it('is up to date in docs/openapi.json (run `npm run openapi`)', async () => {
    expect(await readFile(openApiFile, 'utf8')).toBe(openApiJson())
  })

  it('never makes a reference refuse the null its schema allows', () => {
    // allOf [reference, {type: [object, null]}] accepts no null: use orNull().
    const wrong = [
      ...JSON.stringify(openApiDocument()).matchAll(
        /\{"allOf":\[\{"\$ref":"[^"]+"\},\{"type":\[[^\]]*"null"\]/g,
      ),
    ].map((match) => match[0])
    expect(wrong).toEqual([])
  })
})
