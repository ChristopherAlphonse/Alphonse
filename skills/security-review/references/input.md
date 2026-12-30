# Input lane

## `input-trust`

**Passes when** the server decides permissions, ownership, prices and calculations, and accepts only the fields it names.

- Mass assignment: a request body spread or passed whole into a create or update.
- Schemas that let unknown keys through to the database (`passthrough`, `loose`, `any`, a cast instead of a parse).
- Role, plan, owner, tenant, status, price or tax read from the request.
- Endpoints, server actions and job handlers with no schema at all. Types are not validation.
- Numbers with no bounds, strings and arrays with no maximum length, dates that are not checked.
- Redirect targets, callback URLs and server-side fetches built from input (open redirect, SSRF to internal addresses and cloud metadata, also after a redirect or a DNS change).
- Hidden fields, client state and cookies trusted because the page set them.
- Allowed lists that are too wide, and a check that runs on a different form of the value than the one used.
- Proxies and servers that read one request differently, such as `Content-Length` with `Transfer-Encoding`, or a repeated parameter.

**CWEs:** CWE-20, CWE-103, CWE-104, CWE-112, CWE-129, CWE-183, CWE-436, CWE-441, CWE-444, CWE-454, CWE-472, CWE-501, CWE-601, CWE-642, CWE-807, CWE-915, CWE-918, CWE-1174

## `injection`

**Passes when** queries are parameterized, paths are confined to a folder, and no input reaches a shell.

- String-built SQL, including raw fragments inside an ORM or query builder.
- Column, table, sort and direction names taken from input without an allowed list: parameters do not protect these.
- Operators smuggled through objects in document databases.
- `exec`, `spawn` with a shell, `eval`, `new Function`, and templates compiled from input.
- File paths joined with input. Resolve the path, then check it is still inside the intended folder, symlinks included.
- Arguments that start with `-` and become options of a command, even without a shell.
- Input that picks a class, module, method, template or property name.
- LDAP, XPath, XML, GraphQL and expression-language queries built from input.
- Header, log and email header injection through line breaks.

**CWEs:** CWE-22, CWE-23, CWE-36, CWE-59, CWE-61, CWE-65, CWE-73, CWE-74, CWE-76, CWE-77, CWE-78, CWE-88, CWE-89, CWE-90, CWE-91, CWE-93, CWE-94, CWE-95, CWE-96, CWE-97, CWE-98, CWE-99, CWE-113, CWE-114, CWE-115, CWE-116, CWE-159, CWE-470, CWE-564, CWE-610, CWE-643, CWE-644, CWE-676, CWE-917

## `xss`

**Passes when** user content renders as text, or goes through a real HTML sanitizer.

- `dangerouslySetInnerHTML`, `innerHTML`, `v-html`, and markdown rendered with raw HTML enabled.
- `href` and `src` built from input, which allow `javascript:` and `data:` URLs.
- Data placed inside a script tag or JSON block without escaping.
- Names, notes and descriptions shown to another user or to staff, in public pages, HTML email and generated PDFs.
- A sanitizer that runs before a later step puts markup back.
- Links to untrusted sites that hand them `window.opener`.
- The content security policy: whether it exists, and whether `unsafe-inline` undoes it.

**CWEs:** CWE-79, CWE-80, CWE-83, CWE-86, CWE-1022

## `csrf`

**Passes when** another site cannot make a signed-in browser change state.

- `SameSite`, `Secure` and `HttpOnly` on session cookies.
- GET requests that change state.
- Cookie-authenticated mutations that check neither a token nor `Origin`. Requests that carry only a bearer header are not exposed.
- What the framework really covers: route handlers are often outside its server-action check.
- Sign-in, sign-out, account linking and OAuth `state`.
- Pages with a state-changing button that another site can frame (clickjacking): `frame-ancestors` or `X-Frame-Options`.

**CWEs:** CWE-352, CWE-451, CWE-1021, CWE-1275

## `cors`

**Passes when** only named, trusted origins can read responses, and credentials go only to them.

- `Origin` reflected into the response, or matched by substring, suffix or a loose pattern.
- Credentials allowed together with a reflected, wildcard or `null` origin.
- Development origins left in the production list.
- More methods and headers than the clients use.

Say what a hostile page could read. A wildcard on public, credential-free data is not a finding.

**CWEs:** CWE-942
