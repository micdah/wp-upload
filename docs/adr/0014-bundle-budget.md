# 0014 — Initial bundle budget and lazy loading

Status: Accepted

## Context

The first load decides how fast the library feels, on a desktop and on an iPad over Wi-Fi. Most sessions open
the grid, the folder column and the inspector; fewer open the image editor, the Trash, the palette or the
onboarding screens. Budgets that are too tight push code into contortions that cost more in maintenance than
they save in bytes. The code splits into several dozen files, which an HTTP/1.1 connection fetches only a few
at a time.

## Decision

- The page's entry chunk holds React and what loads the media manager, and no media-manager code.
- **The initial media-manager code, all its files together, is at most 200 kB gzip.** Its CSS counts; fonts
  don't (browsers fetch them per subset on first use).
- What the first grid doesn't need is lazy: detail mode and peek, the image editor, the Trash view,
  onboarding and the plugin screens, the palette and shortcut sheet, the upload tray, the phone chrome and the
  selection bar's actions.
- **The bundler's chunking stays as it is;** the number of files is not optimised. Over a slow connection,
  HTTP/2 at the reverse proxy is the recommended fix, and the README says so.
- **Built files are cached for good:** their names carry content hashes, so the server serves them as
  immutable, while the page itself always revalidates. A request for a built file that doesn't exist answers
  404, never the page.
- **Simple, maintainable code beats sub-kilobyte savings:** no workaround to save less than about 1 kB.
- A script checks the budgets, that the entry holds no media-manager code, and that no mock code reaches a
  production build; the unit suite runs it.

## Alternatives considered

- **A tighter 150 kB budget with a share per area.** Tried and abandoned: areas spent effort on workarounds for
  a few hundred bytes, and shares had to be renegotiated at every merge.
- **No budget.** The initial chunk would grow unnoticed.
- **Everything in one chunk.** Simpler loading, but every session would pay for the editor and the Trash.
- **One vendor chunk for all third-party code,** to halve the number of files. A measurement over a slow
  HTTP/1.1 link showed it saved less than HTTP/2 does without touching the build, while it made the first load
  larger and moved React and Mantine into the entry. On a fast local network the file count costs nothing
  measurable.

## Consequences

- Lazy features show a short loading state on first use, and tests wait for their readiness rather than a
  fixed time.
- Behind an HTTP/1.1 proxy over a slow connection, the first load takes noticeably longer than behind HTTP/2.
- Repeat visits fetch only the page; an old tab left open across an upgrade gets a plain 404 for files of the
  old build instead of the page in their place.
- Raising the budget is a decision, made here, not in the script.
