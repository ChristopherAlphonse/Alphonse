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
- Finalized or paid records that can still be edited, and status changes with no rule on who may make them.
- Public links: tokens are unguessable, expire, can be revoked, and show only what that page needs.
- Default permissions on files, buckets, tables and new accounts that are wider than the feature needs, or wider again after a copy, move or restore.
- One service account, database role or key that holds every permission.
- Database row-level security: it is enabled on the table, and the connection used does not bypass it.

**Attacks to reason through or test:** user A reads and deletes user B's record; a member makes themself an admin; an anonymous request reaches a protected action; a user passes another organization's id.

**CWEs:** CWE-266, CWE-269, CWE-276, CWE-281, CWE-282, CWE-283, CWE-284, CWE-285, CWE-286, CWE-419, CWE-424, CWE-425, CWE-566, CWE-602, CWE-639, CWE-653, CWE-668, CWE-732, CWE-749, CWE-862, CWE-863

## `authentication`

**Passes when** nobody can become another user without that user's current proof, and a proof stops working when it should.

- An operation that needs a signed-in user and has no check, including a second path to the same action (an older API version, a mobile route, an internal port).
- Identity taken from something the caller can set: a header, a referrer, an IP address, a host name, an email in the body, an unverified claim.
- Sessions: a new high-entropy id at sign-in, an expiry, and an end at sign-out, password change and role change. An id in a URL is a leak.
- JWT: signature, algorithm, issuer, audience and expiry are all verified, not only decoded.
- Password reset, email change, magic links and one-time codes: random, short-lived, used once, tied to one account, and sent only to an address already verified.
- Password, email or second-factor changes that do not ask for the current password or a fresh sign-in.
- A second factor that is offered and can be skipped: the full session is issued before it, or another path never asks. Admin accounts with only a password.
- Default, shared, empty or hard-coded passwords, keys and accounts, in code, seeds, migrations and configuration.
- Password rules: a minimum length, no silent truncation, and a check against known leaked passwords when passwords are the only factor.
- Guessing: whether anything slows repeated attempts per account and per address. The limit itself belongs to `rate-limits`.
- OAuth and SSO: `state`, `nonce`, PKCE, an exact redirect address, and accounts linked only by a verified email.
- Names compared in two ways, so that `Admin`, `admin ` or a lookalike becomes someone else.

A password rule you would have set differently is not a finding. When a hosted identity provider owns sign-in, check how its result is verified here, and write a lead for the settings you cannot see.

**Attacks to reason through or test:** use a reset link twice, and after it expires; sign in with the password only when a second factor is on; keep using a session after sign-out; replay a token issued for another application.

**CWEs:** CWE-256, CWE-258, CWE-259, CWE-287, CWE-288, CWE-289, CWE-290, CWE-291, CWE-293, CWE-294, CWE-302, CWE-303, CWE-304, CWE-305, CWE-306, CWE-307, CWE-308, CWE-309, CWE-346, CWE-350, CWE-384, CWE-521, CWE-522, CWE-613, CWE-620, CWE-640, CWE-798, CWE-940, CWE-941, CWE-1390, CWE-1391, CWE-1392, CWE-1393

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
- Tokens or personal data in a URL, which history, logs and the `Referer` header keep.
- Private files under a public folder, directory listings, and backups or exports at a guessable address.
- Tokens and private data kept in browser storage or a long-lived cookie, where any script or later user can read them.

**CWEs:** CWE-200, CWE-201, CWE-219, CWE-359, CWE-402, CWE-497, CWE-538, CWE-539, CWE-540, CWE-548, CWE-552, CWE-598, CWE-615, CWE-922
