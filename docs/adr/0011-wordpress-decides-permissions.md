# 0011 — WordPress decides permissions; unreadable posts are only counted

Status: Accepted

## Context

The app acts as one WordPress user, through that user's Application Password. Editors may change any media;
Authors only their own; lower roles can't upload at all. WordPress's capabilities already express this per
item. Where-used and "attached to" data mention posts, some of which the user isn't allowed to read
(another user's draft or private post).

## Decision

- **WordPress is the authority.** Every plugin route needs `upload_files`; every per-item change checks
  `edit_post` or `delete_post` on that item; batch routes answer per item instead of failing the whole
  request. Folder changes follow FileBird's own rule.
- **The client mirrors, never replaces, those checks:** one `can(action, item)` and `partition()` in front of
  every mutation explain why something is unavailable and avoid doomed requests. A mixed selection acts on the
  user's own items and says how many stay unchanged.
- **The supported role is Editor or higher.** An Author can use the app with others' media read-only. A user
  without `upload_files` gets a screen that says which role is needed.
- **Visibility follows core's read rules,** including folder counts: an Author's counts include only what the
  Author can see.
- **Posts the user can't read are only counted.** Where-used lists only readable posts and counts the rest
  ("Used in 2 places you can't view"), with no id, title, type, status or link. An unreadable parent post
  shows as "a post you can't view". The count still makes the item "used", so a delete still warns.

## Alternatives considered

- **Requiring an Administrator.** Unnecessary, and a bigger blast radius for a leaked Application Password.
- **Permission rules in the app.** They would drift from WordPress's own, including filters other plugins add.
- **Listing unreadable posts as "Private post"** with their type and status, as the app first did. Replaced:
  it told an Author that another user's draft exists and what kind it is.
- **Hiding unreadable usage entirely.** Then an item used only there would look unused and could be deleted.

## Consequences

- Every mutation path needs a per-item check in the plugin and a `can()` check in the client; tests cover both
  roles.
- An Author's view and counts can differ from an Editor's for the same folder, by design.
- The featured-image warning counts only readable posts; an item used only as the featured image of an
  unreadable post is still reported as used.
