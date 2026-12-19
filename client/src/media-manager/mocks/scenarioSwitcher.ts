// The mock's scenario switcher in the bottom-left corner: picking a
// scenario reloads the page with it. Plain DOM, no React, so it never depends
// on the app's providers.

import type { MockContext } from './context'
import { SCENARIO_IDS } from './scenarios'

function reloadWith(ids: string): void {
  const url = new URL(window.location.href)
  url.searchParams.set('mock-scenario', ids)
  window.location.assign(url.href)
}

function switcher(context: MockContext): HTMLElement {
  const box = document.createElement('div')
  box.setAttribute('data-mock-scenario-switcher', '')
  box.style.cssText = [
    'position:fixed',
    'left:8px',
    'bottom:8px',
    'z-index:2147483647',
    'font:12px system-ui,sans-serif',
    'background:rgba(20,20,28,.85)',
    'color:#fff',
    'border-radius:6px',
    'padding:4px 6px',
    'opacity:.6',
  ].join(';')
  box.addEventListener('mouseenter', () => {
    box.style.opacity = '1'
  })
  box.addEventListener('mouseleave', () => {
    box.style.opacity = '.6'
  })
  const label = document.createElement('label')
  label.textContent = 'Mock '
  const select = document.createElement('select')
  select.setAttribute('aria-label', 'Mock scenario')
  select.style.cssText =
    'font:inherit;background:transparent;color:inherit;border:0'
  for (const id of SCENARIO_IDS) {
    const option = document.createElement('option')
    option.value = id
    option.textContent = id
    option.style.color = '#000'
    option.selected = context.settings.scenarios[0] === id
    select.append(option)
  }
  select.addEventListener('change', () => reloadWith(select.value))
  label.append(select)
  box.append(label)
  return box
}

export function installScenarioSwitcher(context: MockContext): void {
  const mount = () => document.body.append(switcher(context))
  if (document.body) {
    mount()
  } else {
    window.addEventListener('DOMContentLoaded', mount, { once: true })
  }
}
