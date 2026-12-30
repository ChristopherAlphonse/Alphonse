# Infrastructure lane

## `rate-limits`

**Passes when** costly and sensitive operations have limits that changing IP address or sending requests at once does not get around.

- Sign-in, password reset, email verification, one-time codes and invitations.
- Email and SMS sending, including a recipient the caller chooses.
- PDF generation, exports, AI calls, uploads and other work that costs money or time.
- Public pages and token lookups that can be guessed at speed.
- The key: by IP alone is weak for a signed-in user, and by account alone allows a lockout. Look for the right mix of IP, user, tenant and operation.
- Client IP read from a header the caller can set.
- A counter that is not atomic, lives in one process's memory, or lets everything through when its store is down.

**CWEs:** CWE-307, CWE-799

## `supply-chain`

**Passes when** dependencies are pinned by a lockfile, installed from it exactly, and watched for known problems.

- No committed lockfile, or CI that installs without the frozen option.
- Install scripts allowed for packages that do not need them.
- Packages from a git URL, a tarball or an unscoped internal name that a public package could take.
- Names one letter away from a popular package.
- Packages, runtimes and base images that are out of support, or that nothing can update.
- No check that would tell anyone about a new advisory.
- CI actions pinned to a moving tag, workflows that run untrusted pull request code with secrets, tokens with more access than needed.
- An advisory counts only when the vulnerable function is reachable. Name the call. If you cannot reach the advisory data, use `needs-investigation` and a lead that names the lockfile.

**CWEs:** CWE-447, CWE-1035, CWE-1104, CWE-1329, CWE-1357, CWE-1395

## `private-caching`

**Passes when** one customer's data can never be served to another from a shared cache.

- Cache keys without the tenant or user, or built by joining values that can collide.
- Framework data and page caches around code that reads a session.
- `Cache-Control` on private responses: `public`, `s-maxage` or missing.
- CDN rules and wildcard route matches that cover private paths.
- Entries that outlive sign-out, a role change, deletion or a revoked link.
- Module-level variables that hold request data between requests.

**CWEs:** CWE-525

## `denial-of-service`

**Passes when** the work one request can cause is bounded, and sign-in does not reveal which accounts exist.

- Regular expressions with nested or overlapping repeats, run on input with no length limit.
- Request bodies, uploads, arrays and nesting depth with no maximum.
- Queries with no limit, page sizes the caller sets, filters on columns with no index.
- Images, archives and PDFs expanded or rendered with no size, time or memory limit.
- Outside calls with no timeout, and retries with no cap or backoff.
- Different text, status or timing for a known and an unknown account at sign-in, sign-up and reset.
- Secrets compared with `===` where an attacker can measure many attempts.

Name the input and the work it causes. "Could be slow" is not a finding.

**CWEs:** CWE-400, CWE-770, CWE-1333
