// Writes docs/openapi.json from the routes. Usage: npm run openapi.
import { writeFile } from 'node:fs/promises'
import { openApiFile, openApiJson } from '../shared/openapi.ts'

await writeFile(openApiFile, openApiJson())
console.log(`Wrote ${openApiFile}`)
