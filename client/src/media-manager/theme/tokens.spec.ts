import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { mediaManagerCssVariablesResolver } from './resolver'
import { mediaManagerTheme } from './theme'
import {
  darkTokens,
  lightTokens,
  sharedTokens,
  typographyTokens,
} from './tokens'

const themeCss = readFileSync(new URL('theme.css', import.meta.url), 'utf8')

describe('design tokens', () => {
  it('give both colour schemes the same semantic tokens', () => {
    expect(Object.keys(lightTokens).sort()).toEqual(
      Object.keys(darkTokens).sort(),
    )
  })

  it('name the self-hosted faces first', () => {
    expect(typographyTokens['--font-ui']).toMatch(/^'Geist Variable', Geist,/)
    expect(typographyTokens['--font-mono']).toMatch(
      /^'Geist Mono Variable', 'Geist Mono',/,
    )
    expect(typographyTokens['--font-brand']).toContain('Orbitron')
  })

  it('drop the slide and morph durations for reduced motion', () => {
    expect(themeCss).toMatch(
      /prefers-reduced-motion: reduce\)\s*{\s*:root:root\s*{\s*--dur-2: 1ms;\s*--dur-morph: 1ms;/,
    )
  })
})

describe('the CSS variables resolver', () => {
  const resolved = mediaManagerCssVariablesResolver(mediaManagerTheme as never)

  it('puts every semantic token in both schemes', () => {
    expect(Object.keys(resolved.dark)).toEqual(
      expect.arrayContaining(Object.keys(darkTokens)),
    )
    expect(Object.keys(resolved.light)).toEqual(
      expect.arrayContaining(Object.keys(lightTokens)),
    )
  })

  it('puts the scheme-independent tokens on :root', () => {
    expect(resolved.variables).toMatchObject(sharedTokens)
  })

  it('points Mantine body, text and primary fills at the tokens', () => {
    for (const scheme of [resolved.dark, resolved.light]) {
      expect(scheme).toMatchObject({
        '--mantine-color-body': 'var(--surface-app)',
        '--mantine-color-text': 'var(--text-1)',
        '--mantine-color-neon-filled': 'var(--accent)',
        '--mantine-primary-color-contrast': 'var(--text-on-accent)',
        '--mantine-color-red-filled': 'var(--danger-fill)',
      })
    }
  })
})

describe('the Mantine theme', () => {
  it('uses the neon accent, the neutral greys and small radii', () => {
    expect(mediaManagerTheme.primaryColor).toBe('neon')
    expect(mediaManagerTheme.primaryShade).toEqual({ light: 7, dark: 4 })
    expect(mediaManagerTheme.colors?.dark).toEqual([
      '#b3b3b3',
      '#8f8f8f',
      '#666666',
      '#333333',
      '#222222',
      '#1c1c1c',
      '#141414',
      '#101010',
      '#0d0d0d',
      '#080808',
    ])
    expect(mediaManagerTheme.colors?.neon?.[4]).toBe('#00e5ff')
    expect(mediaManagerTheme.colors?.neon?.[7]).toBe('#008a9e')
    expect(mediaManagerTheme.defaultRadius).toBe('sm')
  })
})
