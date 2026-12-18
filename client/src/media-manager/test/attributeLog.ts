/**
 * Records every value an attribute takes on `root` or below. For short-lived
 * flags (a nudge that clears when its animation or timer ends), where reading
 * the attribute later races the clearing.
 */
export function recordAttribute(
  root: Element,
  name: string,
): { values: string[]; stop(): void } {
  const values: string[] = []
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      const value = (record.target as Element).getAttribute(name)
      if (value !== null) values.push(value)
    }
  })
  observer.observe(root, {
    subtree: true,
    attributes: true,
    attributeFilter: [name],
  })
  return { values, stop: () => observer.disconnect() }
}

/**
 * Records when `read()` changes, as DOM mutations under `root` happen: for
 * checking how long a timed state lasts, from when it really began rather
 * than from when a test started waiting for it.
 */
export function recordChanges<T>(
  root: Element,
  read: () => T,
): { changes: { at: number; value: T }[]; stop(): void } {
  const changes = [{ at: performance.now(), value: read() }]
  const observer = new MutationObserver(() => {
    const value = read()
    if (value !== changes.at(-1)?.value) {
      changes.push({ at: performance.now(), value })
    }
  })
  observer.observe(root, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
  })
  return { changes, stop: () => observer.disconnect() }
}
