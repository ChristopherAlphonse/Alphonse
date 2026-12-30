# AI and files lane

## `prompt-injection`

**Passes when** hostile text in a prompt or document cannot make the AI feature read or do anything its user could not.

Assume the model will follow an attacker's text. The control has to be outside the model.

- Tools that act with the server's access instead of the signed-in user's.
- Tool arguments the model fills in, such as a user, tenant or record id, used without an ownership check.
- Retrieval that searches across tenants, or filters after the model has seen the text.
- Tools that send, pay, delete or change permissions with no confirmation from the user.
- Untrusted text (documents, web pages, email, names, other users' content) reaching a model that holds such tools.
- Model output rendered as HTML or markdown: images and links can carry data out to another server.
- Model output passed to a shell, a query, `eval` or a file path.
- Secrets, system instructions or other customers' data in the context.
- No cap on tokens, steps or spending for one user.

If the repository calls no model, the category is `not-applicable`: say what you searched for.

**CWEs:** CWE-1427

## `file-uploads`

**Passes when** an uploaded file is checked, stored privately, and can be read only by someone allowed to.

- Type decided from the file name or the client's content type, not from the content.
- Size checked only in the browser, or after the whole file is in memory.
- SVG, HTML and XML served from the application's own origin, where scripts in them run.
- Missing `Content-Disposition: attachment` and `X-Content-Type-Options: nosniff` on user files.
- File names used in paths or object keys: traversal, overwriting, and keys that collide between tenants.
- Buckets or objects that are public, and guessable keys treated as a secret.
- Signed URLs: how long they last, what they allow, and whether ownership is checked before one is issued.
- Signed uploads that do not fix the key, size and type.
- Image, archive and document parsers run on hostile files with no limits.
- PDF generation from HTML that contains user input: it can read local files and internal addresses.
- Downloads by id with no ownership check.
- Temporary files with predictable names, wide permissions, or no cleanup.

**CWEs:** CWE-377, CWE-379, CWE-434, CWE-646
