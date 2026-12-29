# 0023 — Schema-first HTTP API

## Context

The server's API has several readers: the server, which must refuse malformed requests before acting on them;
the client, which must call it with the right paths and bodies; the mock library, which must behave like the
server; and people, who need a contract to read. Written separately, the server's checks, the types, the
mock's checks and the documentation are four copies of the same rules, and they drift apart.

## Decision

- **zod schemas are the contract.** Every request, answer, path and query parameter has a schema in `shared/`,
  with its description. The TypeScript types are inferred from the schemas, never written beside them.
- **Routes are declared from the schemas,** in `shared/` and without handlers. The server registers its
  handlers on those declarations, the client's calls and the mock are type-checked against them, and the
  documentation is generated from them.
- **Requests are validated before any handler runs.** Guards that don't need the request's content (the
  session, the plugin check) come first. An unknown parameter or field is refused.
- **The login lockout is decided in one step with the credentials,** after the body has arrived. Checked only
  before, any number of guesses could pass it while their bodies are still on the way.
- **A JSON body is either left untouched or read to its end.** A guard refuses before the server touches it, and
  Node discards it; validation refuses only after all of it was read. A half-read body would leave a connection
  that stops answering.
- **Answers are typed, not validated at runtime.** The server's specs check every answer against its route's
  declared statuses and schemas.
- **The client imports the contract as types only,** plus constants that have no dependencies. zod never
  reaches its bundle; the bundle check enforces it (ADR 0014).
- **Uploads are the exception to validation by the framework.** A multipart body is streamed to disk and never
  held in memory; its text fields are checked with their schema afterwards.
- **The API documentation is generated:** an OpenAPI document, which the server serves with Swagger UI, and a
  committed copy that can be read without a running server. Prose covers only behaviour that spans routes.
- **The documentation page needs the login and loads nothing from other hosts.** It lives on the app's origin,
  where script can use the reader's session (ADR 0012), so Swagger UI's files ship with the server.

## Alternatives considered

- **Hand-written checks, types and an API reference,** kept in step by a type-level drift check and by care.
  Replaced: every new field was written four times, and the reference had grown longer than the code it
  described.
- **Validating answers at runtime.** It would catch a plugin that breaks its contract, but costs time on the
  largest answers, which hold the whole collection. The contract tests against the plugin cover it.
- **Swagger UI from a content delivery network.** Smaller image, but another host's script would run with the
  user's session.
- **Generating the plugin's API reference too.** The plugin is PHP and doesn't use these schemas.

## Consequences

- One edit to a schema changes the server's validation, the types, the client's compile-time checks, the mock
  and the documentation. The committed document must be generated again; a test fails until it is.
- The server's image includes zod and Swagger UI.
