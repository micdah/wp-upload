# 0012 — Server security posture

Status: Accepted

## Context

The server holds a WordPress Application Password that can change and delete a site's media, and it may be
exposed to the internet behind a reverse proxy. Its only protection is its own login. It fetches files from
URLs that WordPress, and indirectly any user who can register media by URL, controls.

## Decision

- **Credentials stay on the server.** The browser only ever holds a session cookie.
- **A login page and a signed, stateless session cookie** (`HttpOnly`, `SameSite=Lax`, `Secure` over HTTPS,
  scoped to the mount path). No HTTP Basic Auth, and nothing ever sends `WWW-Authenticate`, so browsers never
  show their own prompt.
- **Cross-site requests:** non-GET requests that the browser marks as cross-site, sibling subdomains included,
  are refused.
- **A login lockout** per client address, with the proxy hop count configured explicitly, because a wrong
  guess either locks everyone out or lets clients spoof their address.
- **Errors keep meanings apart:** under `/api` a 401 only ever means "your app session is gone". A WordPress
  401 (the Application Password was rejected) becomes a 502, and the plugin never answers 401 (it uses 403).
- **Downloads** stream through the server without WordPress credentials, with a separate HTTP client that
  never sends the Application Password, opens a new connection per hop and ignores `HTTP(S)_PROXY`. A file may
  come from a private address only on `WP_URL`'s own host and port or on an explicitly allowed host; every
  other host and every redirect must resolve to public addresses, checked on the address actually used.
- **Dependencies:** known-vulnerable dependencies are updated at once. CI fails on high or critical
  advisories, and fails rather than passes when the registry can't answer. An advisory without a fix gets an
  exception with a reason and an expiry within 90 days, never a disabled check.

## Alternatives considered

- **HTTP Basic Auth,** which the app first used. Replaced: browsers show their own prompt, password managers
  handle it poorly, and there is no logout.
- **Server-side sessions.** Would need storage (ADR 0002); a signed cookie changes when the secret or the app
  password changes, which logs everyone out when needed.
- **Downloads with WordPress credentials.** The password would travel to CDNs and any host a redirect names.
  Sites that protect their uploads get a clear download error instead.
- **Trusting whatever host an item's URL names.** Tried and reverted: a user who can register media by URL
  could point the first hop at the server's own network.
- **Honouring `HTTP(S)_PROXY` for downloads.** A proxy would stand in for the target's address and hide it
  from the check.

## Consequences

- Sites whose files live on a private address under another name or port must list that host.
- A copied session cookie stays valid until it expires; changing the secret or the app password ends every
  session.
- The audit needs the npm registry; an outage fails CI's static job until it answers.
