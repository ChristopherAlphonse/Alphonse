# Access lane

## `access-control`

**Passes when** the server enforces ownership and role on every operation, at the data-access boundary.

Trace every route, server action, webhook and background job in the threat map that reads or changes something a user or tenant owns.

- A lookup, update or delete by id whose query has no owner or tenant condition. A check after the load is acceptable only when nothing leaks first.
- Tenant or user id taken from the body, query, header or path instead of the session.
- Permission checked only in the page, the component or a client hook.
- Server actions: each is a public endpoint, whatever page renders it.
- Background jobs that trust ids in the queue message, or run with more access than the user who queued them.
- Role, plan or permission fields a user can change through a profile or account update.
- List, search, export, count and bulk endpoints, which are often missed when the single read is guarded.
- Nested resources: the parent is checked and the child id is not.
- Sessions: expiry, rotation at sign-in, invalidation at sign-out, password change and role change.
- JWT: signature, algorithm, issuer, audience and expiry are all verified, not only decoded.
- Finalized or paid records that can still be edited, and status changes with no rule on who may make them.
- Public links: tokens are unguessable, expire, can be revoked, and show only what that page needs.
- Database row-level security: it is enabled on the table, and the connection used does not bypass it.

**Attacks to reason through or test:** user A reads and deletes user B's record; a member makes themself an admin; an anonymous request reaches a protected action; a user passes another organization's id.

## `data-exposure`

**Passes when** a response carries only the fields its client needs.

- Whole database rows returned from an API, or passed as props to a client component.
- Password hashes, reset tokens, session tokens, provider customer ids, internal metadata.
- Server-only environment variables with a public prefix, or imported by client code.
- Secrets committed to the repository, including history the source points to.
- Tokens, credentials or personal data in logs, traces, analytics and error reports.
- Error messages that return stack traces, queries or internal paths.
- Responses that differ for "does not exist" and "not yours", when that reveals private information.
- Source maps and debug endpoints served in production.
