# Input lane

## `input-trust`

**Passes when** the server decides permissions, ownership, prices and calculations, and accepts only the fields it names.

- Mass assignment: a request body spread or passed whole into a create or update.
- Schemas that let unknown keys through to the database (`passthrough`, `loose`, `any`, a cast instead of a parse).
- Role, plan, owner, tenant, status, price or tax read from the request.
- Endpoints, server actions and job handlers with no schema at all. Types are not validation.
- Numbers with no bounds, strings and arrays with no maximum length, dates that are not checked.
- Redirect targets, callback URLs and server-side fetches built from input (open redirect, SSRF to internal addresses).

## `injection`

**Passes when** queries are parameterized, paths are confined to a folder, and no input reaches a shell.

- String-built SQL, including raw fragments inside an ORM or query builder.
- Column, table, sort and direction names taken from input without an allowed list: parameters do not protect these.
- Operators smuggled through objects in document databases.
- `exec`, `spawn` with a shell, `eval`, `new Function`, and templates compiled from input.
- File paths joined with input. Resolve the path, then check it is still inside the intended folder, symlinks included.
- Header, log and email header injection through line breaks.

## `xss`

**Passes when** user content renders as text, or goes through a real HTML sanitizer.

- `dangerouslySetInnerHTML`, `innerHTML`, `v-html`, and markdown rendered with raw HTML enabled.
- `href` and `src` built from input, which allow `javascript:` and `data:` URLs.
- Data placed inside a script tag or JSON block without escaping.
- Names, notes and descriptions shown to another user or to staff, in public pages, HTML email and generated PDFs.
- A sanitizer that runs before a later step puts markup back.
- The content security policy: whether it exists, and whether `unsafe-inline` undoes it.

## `csrf`

**Passes when** another site cannot make a signed-in browser change state.

- `SameSite`, `Secure` and `HttpOnly` on session cookies.
- GET requests that change state.
- Cookie-authenticated mutations that check neither a token nor `Origin`. Requests that carry only a bearer header are not exposed.
- What the framework really covers: route handlers are often outside its server-action check.
- Sign-in, sign-out, account linking and OAuth `state`.

## `cors`

**Passes when** only named, trusted origins can read responses, and credentials go only to them.

- `Origin` reflected into the response, or matched by substring, suffix or a loose pattern.
- Credentials allowed together with a reflected, wildcard or `null` origin.
- Development origins left in the production list.
- More methods and headers than the clients use.

Say what a hostile page could read. A wildcard on public, credential-free data is not a finding.
