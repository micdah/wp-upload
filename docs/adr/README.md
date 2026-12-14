# Architecture Decision Records

Each ADR records one decision: its context, the decision, the alternatives considered, and its consequences.
Refer to them as "ADR 0007".

The other docs describe *what* the app does and how it is built: [architecture.md](../architecture.md),
[behaviour.md](../behaviour.md), [development.md](../development.md) and the
[server](../server-api.md) and [plugin](../plugin-api.md) API references. They link here for *why*. Neither
repeats the other: numbers, limits, routes and field names live in the docs and the code, and an ADR names a
number only when the number is the decision.

The records below are a snapshot of the decisions as accepted at 1.0, so all of them are Accepted. Paths that
were tried and reverted before 1.0 are recorded in the alternatives of the ADR that replaced them.

**Coherence rule.** Whenever an ADR is added, changed or superseded:

1. Re-read all ADRs and fix any that contradict each other.
2. Check the docs, the README, `shared/` and the code against the change. Raise every discrepancy and decide
   how to resolve it: update the work, amend the ADR, or accept it and note it. Never fix it silently.

A code or doc change that contradicts an ADR either changes course or comes with an amended or new ADR in the
same change.

**Authoring rules.**

- Edit an ADR only when a decision or one of its rules changes. Building out a feature within the rules needs
  no ADR edit. Edit in place; git keeps the history.
- Add an ADR only for a new concept.
- Prefer a few concept-level ADRs to many narrow ones, and merge ADRs that describe one concept.
- Never write a rule that forces ADR edits on routine changes.

**Numbering and status.** Numbers are never reused. To reverse or replace a decision, write a new ADR, set the
old one's status to "Superseded by ADR NNNN", and move the old decision into the new one's alternatives.

| #    | Title | Status |
| ---- | ----- | ------ |
| 0001 | [A required companion plugin does all SQL](0001-companion-plugin-does-all-sql.md) | Accepted |
| 0002 | [A thin, stateless server without a database](0002-thin-server-without-database.md) | Accepted |
| 0003 | [One library revision for caching and change detection](0003-library-revision.md) | Accepted |
| 0004 | [The client holds the whole ordered collection and hydrates what's visible](0004-whole-collection-in-client.md) | Accepted |
| 0005 | [Long operations are server jobs; bulk operations are chunked by the client](0005-server-jobs-and-client-chunked-bulk.md) | Accepted |
| 0006 | [Uploads go through the server and are recovered exactly, never guessed](0006-exact-upload-recovery.md) | Accepted |
| 0007 | [Image edits happen in place and keep the id and URL](0007-in-place-image-edits.md) | Accepted |
| 0008 | [FileBird is optional and never modified](0008-filebird-optional-never-modified.md) | Accepted |
| 0009 | [Where-used index scope and conservative counting](0009-where-used-index.md) | Accepted |
| 0010 | [Plugin packaging, versioning and compatibility](0010-plugin-packaging-and-versioning.md) | Accepted |
| 0011 | [WordPress decides permissions; unreadable posts are only counted](0011-wordpress-decides-permissions.md) | Accepted |
| 0012 | [Server security posture](0012-server-security.md) | Accepted |
| 0013 | [Client architecture and state ownership](0013-client-architecture.md) | Accepted |
| 0014 | [Initial bundle budget and lazy loading](0014-bundle-budget.md) | Accepted |
| 0015 | [Focus and selection are separate; clicks focus, modifiers select](0015-focus-and-selection.md) | Accepted |
| 0016 | [Delete means Trash; permanent delete is explicit](0016-delete-means-trash.md) | Accepted |
| 0017 | [Undo outlives its toast and never overwrites later changes](0017-undo.md) | Accepted |
| 0018 | [Keyboard shortcuts work on US and Danish layouts](0018-keyboard-layouts.md) | Accepted |
| 0019 | [Accessibility target: WCAG 2.2 AA](0019-accessibility-target.md) | Accepted |
| 0020 | [Testing strategy; local Docker equals CI](0020-testing-strategy.md) | Accepted |
| 0021 | [CI and releases](0021-ci-and-releases.md) | Accepted |
| 0022 | [Target devices](0022-target-devices.md) | Accepted |
