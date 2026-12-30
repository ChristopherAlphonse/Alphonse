# Hardening lane

The other lanes follow an attack through one feature. This one checks the protections every feature leans on. Read the shared helpers, the configuration, the server setup and the deploy files, then the callers that skip them.

A protection that lives outside the repository, such as TLS at a proxy or an alert in a monitoring tool, is neither `passed` nor a finding until you know: write a lead that names the setting.

## `cryptography`

**Passes when** secrets and private data are encrypted or hashed with a current algorithm, random values cannot be guessed, and keys live outside the code.

- Passwords stored in clear, encoded, encrypted, or hashed with a fast hash (MD5, SHA-1, SHA-256), no salt, a shared salt or too little work. Expect Argon2, scrypt, bcrypt, yescrypt or PBKDF2.
- `Math.random`, a timestamp, a counter, a seeded generator or a short value used for a token, code, password, key or id that must be secret.
- Broken or weak choices where security depends on them: MD5, SHA-1, DES, RC4, ECB, RSA without OAEP, short keys, home-made schemes.
- A fixed or reused nonce or IV, and encryption with no authentication (CBC or CTR alone).
- Keys in the source, derived from a password without a key-derivation function, shared between environments, or with no way to rotate or expire them.
- Signatures and tokens that are decoded and not verified, or that let the message choose the algorithm.
- Private data sent over plain HTTP, SMTP or a database connection without TLS.
- Certificate checks turned off or narrowed: `rejectUnauthorized: false`, `verify=False`, an ignored host name, expiry, chain or revocation.
- Sensitive columns, files, backups or tokens stored in clear when a stolen copy is enough to use them.

A fast hash is fine for a cache key, a checksum or a lookup of a long random token.

**CWEs:** CWE-261, CWE-295, CWE-296, CWE-297, CWE-298, CWE-299, CWE-300, CWE-311, CWE-312, CWE-313, CWE-316, CWE-319, CWE-320, CWE-321, CWE-322, CWE-323, CWE-324, CWE-325, CWE-326, CWE-327, CWE-328, CWE-329, CWE-330, CWE-331, CWE-332, CWE-334, CWE-335, CWE-336, CWE-337, CWE-338, CWE-340, CWE-342, CWE-347, CWE-523, CWE-757, CWE-759, CWE-760, CWE-780, CWE-916, CWE-1240, CWE-1241

## `misconfiguration`

**Passes when** production runs with safe settings, and nothing that is only for development or administration is reachable.

- Default accounts, sample apps, admin consoles, debug mode, verbose errors or test routes that production can reach.
- Security headers that a page needs and nothing sets: HSTS, `X-Content-Type-Options`, `Referrer-Policy`, and a content security policy with `frame-ancestors`.
- Session cookies without `Secure` or `HttpOnly`, or with private data readable inside them.
- XML parsers that resolve external entities or expand nested ones.
- Passwords and keys in committed configuration, container images or build arguments, or environment values printed, sent to the client or returned by a route.
- Settings a request can change, and security values fixed in code so no environment can tighten them.
- Cloud and container files: public buckets, `0.0.0.0/0` on an internal port, wildcard IAM actions, containers running as root, services exposed without need.
- Framework protections switched off: escaping, CSRF, validation, host checks, strict transport.
- A path protected only because nobody knows it.
- Features, ports, packages and permissions that nothing uses.

**CWEs:** CWE-5, CWE-11, CWE-13, CWE-15, CWE-16, CWE-260, CWE-315, CWE-489, CWE-526, CWE-547, CWE-611, CWE-614, CWE-656, CWE-657, CWE-693, CWE-776, CWE-1004, CWE-1125

## `integrity`

**Passes when** code, updates and data from outside are verified before they are trusted.

- Untrusted data deserialized into live objects: `pickle`, `yaml.load`, Java or PHP native serialization, `BinaryFormatter`, `node-serialize`, `eval` of a payload.
- Scripts and styles loaded from another host with no `integrity` attribute or no pinned version.
- Installers, updates, plugins, models or binaries downloaded and run with no signature or checksum: `curl | sh`, an auto-update over a mutable URL.
- Cookies, hidden fields, client storage or messages trusted for a decision with no signature.
- Events and callbacks from another service accepted with no proof of who sent them.
- Library, module or executable paths that come from the environment, a writable folder or the current directory.
- Build and deploy steps that anyone can change without review, or that publish what was not built from the reviewed commit.
- Obfuscated code, hidden network calls or install hooks in the repository itself.
- Shared or public mutable state that another module, plugin or request can change.
- Mobile components exported to other apps with no permission.

**CWEs:** CWE-345, CWE-353, CWE-426, CWE-427, CWE-493, CWE-494, CWE-500, CWE-502, CWE-506, CWE-509, CWE-565, CWE-784, CWE-829, CWE-830, CWE-926

## `error-handling`

**Passes when** a failure refuses the action, leaves the state as it was, and tells the caller nothing private.

- Fail open: a permission, signature, limit or fraud check that allows the action when it throws, times out or gets an odd answer.
- `catch` blocks that swallow the error and go on as if the step worked, and promises nobody awaits.
- Return values and status codes that say "failed" and are not checked.
- Several writes where a failure in the middle leaves half of them. The transaction must roll back.
- Files, locks, connections and memory not released on the error path, which an attacker can repeat.
- One bad request that ends the process for everyone: an uncaught exception, a null value, a division by zero, an explicit exit.
- Missing, repeated, extra or wrongly typed parameters that reach code which assumes they are right.
- `switch` and `if` chains on a role, status or type where the unknown case falls into an allowed one.
- Stack traces, queries, paths or versions in an error response, and no general error page or handler.
- A refused operation that is retried with more access, or half done before the refusal.

Name what makes it fail: an outage, a timeout or a malformed request is a trigger.

**CWEs:** CWE-209, CWE-215, CWE-234, CWE-235, CWE-248, CWE-252, CWE-274, CWE-280, CWE-369, CWE-382, CWE-390, CWE-391, CWE-394, CWE-396, CWE-397, CWE-460, CWE-476, CWE-478, CWE-484, CWE-550, CWE-628, CWE-636, CWE-703, CWE-754, CWE-755, CWE-756

## `logging-alerting`

**Passes when** an attack on the application leaves a record that the attacker cannot change, and someone is told.

- Security events with no record: failed and successful sign-in, a refused permission check, a rejected signature or token, a password, role, key or payment change, an admin action, an export.
- Records that cannot answer who, what, from where and when.
- Records kept only on the machine or container that is replaced, or in a table the application may edit or delete.
- No alert on repeated failures. The rule may live in a monitoring tool: when the repository does not show one, write a lead.
- User input written to a log without encoding, so line breaks forge entries.
- Passwords, tokens, card numbers or personal data in a log.
- Errors on security paths dropped before anything records them.

A missing record is a finding when you can name the attack that would go unseen, such as password guessing, and the line where the event happens. Rate it `low`, or `medium` when it hides changes to money, roles or other tenants' data. One missing logger is one finding, however many events it misses.

**CWEs:** CWE-117, CWE-221, CWE-223, CWE-532, CWE-778
