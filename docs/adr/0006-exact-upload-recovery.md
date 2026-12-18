# 0006 — Uploads go through the server and are recovered exactly, never guessed

## Context

Users upload dozens of large photos at once, often from an iPad. WordPress creates the attachment first and
then generates its smaller sizes in the same request. For a big photo under parallel load that can outlast
PHP's `max_execution_time` (30 seconds on many hosts): the request dies with a 500, or a proxy's 502 when PHP
is killed, and the item exists without its sizes. Browsers also allow only about six connections per host,
which slow uploads can use up, starving the UI's own requests.

## Decision

- **Uploads go through the server.** The browser sends each file to the server, which stores it in a temp
  file, answers, and uploads it to WordPress as a job under the shared concurrency budget (ADR 0005). Closing
  the tab after that doesn't stop the upload.
- **Every tab finds the server's uploads.** The server lists the upload jobs it still knows, and every tab
  shows them: after a reload, and when another tab or device started them. Rules:
  - A job leaves the list when a user removes its row (or closes the tray) in any tab, or when it expires.
    Hiding a finished batch by itself is local to the tab.
  - A tab never shows an upload twice, its own included.
  - An adopted upload can't be retried from the browser, which doesn't have the file; the user drops it
    again, and the duplicate check catches what already arrived.
  - While files are only in the browser, the page asks before it closes, and the tray says when every file
    is on the server.
- **A transfer cap in the browser** keeps at least one connection free for polling and the UI, whatever the
  user's parallel-uploads setting.
- **Exact recovery.** When the create fails, the server looks for the item it created and, if found,
  finishes it with core's `post-process` endpoint, as the block editor does, within a time budget. It finds
  the item only by:
  1. WordPress's `X-WP-Upload-Attachment-ID` header, sent before the sizes are made; else
  2. a random **upload token** that every upload carries and the plugin stores on the new item, looked up
     among the current user's own items. Several matches are a conflict, never a choice.

  If neither finds it, the upload fails as before. When the lookup itself can't answer, the token is kept, so
  a retry of the same file asks again before uploading anything.
- **Never guess.** The item is never chosen by file name, title or date.
- An item found after a 4xx error is finished too, and the job reports WordPress's error as a warning.
- The server files the item into its folder through the plugin, not through FileBird's upload parameter,
  which doesn't check that the folder exists.
- The token stays on the item after the upload; only its uploader can find it, and uninstalling the plugin
  removes it.

## Alternatives considered

- **Reconnecting from the browser's own storage** (job ids in `localStorage`). Same browser only, and an
  expired job can't be told from a lost one. The server already holds the jobs, so listing them costs no new
  state.

- **Failing the upload,** as the app first did. Tried and replaced: the user retried, and the retry uploaded a
  duplicate (`photo-1.jpg`) next to the item WordPress had already created.
- **Finding the item by file name and upload time.** Rejected: on a busy site another upload of the same name
  in the same minute is likely, and finishing or filing the wrong item is worse than failing.
- **Uploading directly from the browser to WordPress.** The Application Password would have to reach the
  browser, there would be no shared budget across tabs, and a closed tab would stop the upload.
- **WordPress's newer client-side media processing routes.** Not needed: multipart through the server plus
  `post-process` covers the case, without depending on the newest WordPress.
- **Deleting the token once the upload finished.** Only the server knows when that is, and a plugin-side
  delete on metadata save would remove it in exactly the case it exists for.

## Consequences

- Retrying a failed upload never creates a duplicate when the first attempt reached WordPress.
- Exact recovery needs the plugin's token lookup; the server requires the plugin API level that has it
  (ADR 0010).
- The server needs temp disk space for files in flight.
- Upload progress survives a reload and is visible across devices, so a user can leave once the files are on
  the server. Files still in the browser are lost on a reload.
- Since there is one app login, every tab sees every upload in progress.
- A server restart forgets uploads still in progress; the client says so (ADR 0002).
