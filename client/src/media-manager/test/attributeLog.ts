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
