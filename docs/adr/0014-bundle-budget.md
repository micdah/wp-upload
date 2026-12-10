# 0014 — Initial bundle budget and lazy loading

Status: Accepted

## Context

The first load decides how fast the library feels, on a desktop and on an iPad over Wi-Fi. Most sessions open
the grid, the folder column and the inspector; fewer open the image editor, the Trash, the palette or the
onboarding screens. Budgets that are too tight push code into contortions that cost more in maintenance than
they save in bytes.

## Decision

- The page's entry chunk holds only login and boot, and contains no media-manager code.
- **The initial media-manager code, all its files together, is at most 200 kB gzip.** Its CSS counts; fonts
  don't (browsers fetch them per subset on first use).
- What the first grid doesn't need is lazy: detail mode and peek, the image editor, the Trash view,
  onboarding and the plugin screens, the palette and shortcut sheet, the upload tray, the phone chrome and the
  selection bar's actions.
- **Simple, maintainable code beats sub-kilobyte savings:** no workaround to save less than about 1 kB.
- A script checks the budgets, that the entry holds no media-manager code, and that no mock code reaches a
  production build; the unit suite runs it.

## Alternatives considered

- **A tighter 150 kB budget with a share per area.** Tried and abandoned: areas spent effort on workarounds for
  a few hundred bytes, and shares had to be renegotiated at every merge.
- **No budget.** The initial chunk would grow unnoticed.
- **Everything in one chunk.** Simpler loading, but every session would pay for the editor and the Trash.

## Consequences

- Lazy features show a short loading state on first use, and tests wait for their readiness rather than a
  fixed time.
- More, smaller files on first load; behind HTTP/1.1 or a slow proxy the request count matters too.
- Raising the budget is a decision, made here, not in the script.
