# Nootion API

Nootion's REST API lets scripts and other apps (Home Assistant, n8n, a backup script…) read and write pages, query
and fill databases, and search, as you, with a **personal token**. AI assistants connect more simply through the
[MCP server](MCP.md).

- [Tokens](#tokens)
- [Requests and errors](#requests-and-errors)
- [Spaces and pages](#spaces-and-pages)
- [Page content](#page-content)
- [Databases](#databases)
- [Files](#files)
- [Automations](#automations)
- [Recurring templates](#recurring-templates)
- [Comments](#comments)
- [Search](#search)
- [Examples](#examples)

## Tokens

Create a token in **My account › API tokens**:

- **Name**: to recognise it later (e.g. "Home Assistant").
- **Spaces**: the spaces it can reach, among those you belong to. Pages shared with you from other spaces are out of
  its reach.
- **Access**: *read only* (it can read and search, nothing else) or *read and write*. With write access it can do
  what you can do in those spaces.
- **Expiry**: 30, 90 or 365 days, or never.

The token (`nt_…`) is shown **once**: copy it then. The list shows when each token was last used, apps connected
with OAuth (such as Claude), and what was changed with your tokens; revoke one there and apps using it stop at once.
Page versions written with a token are marked with its name in the page's history. A token stops working too when it expires or when your account is disabled.

A token can't change your account, other tokens, sharing or public links, delete pages for good (the trash keeps
what it deletes), or use the administration. It can delete an attachment no page uses any more; that one is gone for good.
A button runs with the rights of whoever clicks it, so one written with a token may only name databases, pages and
templates the token reaches, without webhooks, links to open, formulas, calculations or `{{page.content}}` (`403 button_out_of_scope`).
Copies of buttons made with a token (duplication, templates) keep only those steps. Automations and recurring templates
saved with a token keep running within the token's spaces.
`GET`, `POST` and `PATCH /api/pages/:id/button-blocks` read, add and change [form buttons](MCP.md#form-buttons).

## Requests and errors

Send the token in the `Authorization` header, and JSON bodies with `Content-Type: application/json`:

```sh
curl https://nootion.example.com/api/auth/me -H "Authorization: Bearer nt_…"
```

Answers are JSON. Errors have an HTTP status and a body like `{ "error": "token_read_only", "message": "This API
token is read-only." }` (the message is in your interface language):

| Status | `error` | Meaning |
| --- | --- | --- |
| 400 | `invalid_input`, `bad_content`, `unknown_property`… | The request is wrong; the message says what. |
| 401 | `bad_token` | Unknown, revoked or expired token. |
| 403 | `token_not_allowed` | Tokens can't make this request (see above). |
| 403 | `token_read_only` | Writing with a read-only token. |
| 404 | `not_found` | It doesn't exist, or the token can't reach it (they are not told apart). |
| 409 | Conflict | Stale guard, conflicting identity or closed bulk admission (see route contract). |
| 423 | Locked | Native structure/host lock prevents the write. |
| 429 | `too_many_requests` | More than 300 requests in a minute with this token (`API_RATE_LIMIT` on the server changes it). `Retry-After` gives the seconds until the next request counts. |

Ids are UUIDs except opaque server-issued bulk operation identities. Dates are ISO 8601. The native [token allowlist](../apps/server/src/api-tokens.ts) and route schemas are authoritative for access and parameters; not every internal browser route is exposed to API tokens.

## Spaces and pages

| Request | What it does |
| --- | --- |
| `GET /api/auth/me` | The token's user. |
| `GET /api/users` | The people you work with (`id`, `name`, `email`), for person columns and mentions: those who share a space or a page with you. Administrators get everyone. |
| `GET /api/workspaces` | The token's spaces, with your role in each (`viewer` with a read-only token). |
| `GET /api/workspaces/:id/trash` | The pages, databases and rows of a space in the trash that you may restore (`id`, `title`, `icon`, `deletedAt`), latest first. A page's subpages are not listed: they come back with it. |
| `GET /api/workspaces/:id/pages` | Every page and database of a space (`id`, `parentId`, `kind`, `title`, `icon`, `position`, and the settings `fullWidth`, `locked`, `font`, `description`). Database rows are not listed: query their database. |
| `GET /api/pages/:id` | A page's details: title, icon, cover, `kind` (`page`, `database` or `row`), your role, breadcrumb. A row whose database takes covers from a file column (`config.cover` on that column) gets the first image of its cell as `cover`, with `coverProperty` naming the column. |
| `POST /api/pages` | Creates a page: `{ "workspaceId", "parentId": null, "title", "icon"?, "fullWidth"?, "markdown"? }` (or `content`, see below). A subpage gets a link at the end of its parent, unless `"linkInParent": false`. |
| `PATCH /api/pages/:id` | Changes `title`, `icon`, `cover` (`https://…` image, `/api/attachments/:id` image of this page (PNG, JPEG, GIF, WebP or AVIF), or `gradient:<name>`) and its `coverCredit`, `coverPosition`, `fullWidth`, `description` (databases), `locked`. While a page is locked, changes to its content, title, icon or cover (and, for a database, to its columns, views and templates) answer `423 Locked`. `font` (`sans`, `serif`, `mono`, `null` for the server's default, or the id of a font listed by `GET /api/fonts`) is also accepted, locked or not; an unknown font id answers `400 bad_font`. |
| `POST /api/pages/:id/move` | Moves it: `{ "parentId": "…" or null, "index"?, "workspaceId"? }`. A line holding only a link to it moves with it, from the old parent to the end of the new one. With `workspaceId`, it goes to another space with all its subpages (owners and editors of both spaces only; `parentId` must then be a page of that space, or null). |
| `DELETE /api/pages/:id` | Moves it to the trash, with its subpages. |
| `POST /api/pages/:id/restore` | Takes it out of the trash. |
| `GET /api/pages/:id/backlinks` | Pages that link to it. |
| `GET /api/pages/all` | Every page and database you can read, with its space, `path`, author and dates. |
| `GET /api/pages/graph` | The same pages as `nodes`, and `links` between them: `child` (a subpage) or `link` (a link or mention in the content). With `?rows=1`, database rows are there too (`kind: "row"`), each a `child` of its database, with a `link` for each row a relation cell holds, and its `tags` (`"columnId:optionId"` of its select and multi-select cells). `tags` lists those columns and their options, to filter by. |
| `GET /api/pages/:id/history` | Its versions; `GET /api/pages/:id/history/:versionId` reads one (`title`, `createdAt`, `content` and `markdown`). |
| `POST /api/pages/:id/history/:versionId/restore` | Puts that version back, content and title. The current content is saved as a version first. |
| `POST /api/pages/:id/history/:versionId/restore-block` | Puts one block of that version back, leaving the rest of the page as it is: `{ "path": [index] }` for a block at the top of the page, `[list, item]` for an item of a list. With `"replaces": { "versionId", "path" }` (the block it became in a later version), it takes that block's place when it is still in the page; otherwise it goes back next to the nearest block around it that is still there. Answers `{ "result": "inserted" \| "replaced" \| "already" }`. The page as it was before is kept in its history. |
| `GET /api/inbox` | Your inbox (`pageId`, made on first use in your personal space) and the notes still in it (`items`, newest first). |
| `POST /api/inbox` | Needs a token that reaches your personal space, like the request above. Drops a note in it: `{ "text", "title"?, "url"? }`. Without a title, the first line of the text is the title. Notes are subpages of the inbox: file one by moving it. |
| `GET /api/journal?from=YYYY-MM-DD&to=YYYY-MM-DD` | Your daily notes between two days (`days`: `date`, `pageId`, `title`), the nearest ones before and after (`before`, `after`), the journal page (`pageId`, made on first use in your personal space) and the template new notes start from (`templateId`). With a read-only token, an account without a journal answers `404 no_journal` instead of making it. Tokens reach `GET /api/journal` and `POST /api/journal/day`, not `PUT /api/journal/settings`. |
| `POST /api/journal/day` | Needs a token that reaches your personal space. `{ "date": "YYYY-MM-DD" }`: the note of that day (`page`), made if it doesn't exist yet (`created: true`). The date is the caller's: the server doesn't guess a time zone. `PUT /api/journal/settings` with `{ "templateId" }` (a page template, or `null`) chooses what new notes start from. |
| `GET /api/pages/templates` | Page templates; `POST /api/pages/:id/apply-template` with `{ "templateId" }` fills an empty page from one. |
| `GET /api/gallery` | The template gallery (`templates`: `id`, `source` - `builtin`, `server` or `space` -, `name`, `description`, `icon`, `contents`) and whether it is on (`enabled`). |
| `POST /api/gallery/use` | `{ "id", "pageId" }` fills an empty page from a template of the gallery, `{ "id", "workspaceId" }` makes a new page at the top of a space; answers `{ "pageId" }`. |
| `GET /api/gallery/:id/file` | A template as a `.nootion-template.json` file: a gallery template, or a page by its id. `POST /api/gallery/import` (a form with `file` and `workspaceId`) makes a template page from such a file. |

An `icon` is an emoji, or `icon:<id>` for an image uploaded in the icon picker: `GET /api/icons` lists them, and the image is at `/api/icons/<id>/image`.

## Page content

Pages and database rows have content. It is read and written as **Markdown**, or as the editor's JSON
(ProseMirror) for everything Markdown can't say.

| Request | What it does |
| --- | --- |
| `GET /api/pages/:id/content` | `{ "id", "title", "markdown", "content" }`. Includes what people are typing right now. |
| `PUT /api/pages/:id/content` | Replaces the content: `{ "markdown": "…" }` or `{ "content": { "type": "doc", … } }`. The previous content stays in the page's history. |
| `POST /api/pages/:id/content` | Adds at the end of the page, same body. With `"beforeBlankLine": true`, before the empty line kept at the end of the page (and in place of the only line of an empty page). |
| `GET /api/pages/:id/linked-database-views` | Read authorized linked blocks, local views and content revision without initializing views. |
| `POST /api/pages/:id/linked-database-views` | Insert a linked database block and initial tab: databaseId, linkId, optional name/type/config/placement. |
| `POST /api/pages/:id/linked-database-views/tabs` | Add a tab: databaseId, linkId, requestId, name, type, optional config. |
| `PATCH /api/pages/:id/linked-database-views/tabs` | Patch one tab: databaseId, linkId, viewId, optional name/type/config. |
| `GET /api/pages/:id/dashboard-widgets` | Discover authorized physical native database-backed widgets, including legacy paths and page revision. |
| `POST /api/pages/:id/dashboard-widgets` | Insert a typed widget: blockId, expectedRevision, config, optional placement. |
| `PATCH /api/pages/:id/dashboard-widgets` | Patch one typed widget: blockId, expectedRevision, partial config, optional legacyPath for explicit adoption. A `config.kind` of another kind in the same family changes the widget's kind (answer adds `kindChange`; settings that cannot be carried need `confirmDrop: true`). |
| `POST /api/pages/:id/blocks/delete` | Remove one block of the root or a native column: exactly one of blockId, linkId or path, expectedRevision, `confirm: true`. The previous content is kept as a page version. |
| `GET /api/pages/:id/dashboard-layout` | Read authorized physical structural descriptors and canonical page revision without mutation. |
| `POST /api/pages/:id/dashboard-layout` | Create a native column group: blockId, columnIds (2-3 UUIDs), expectedRevision, optional widths and root placement. |
| `PATCH /api/pages/:id/dashboard-layout` | Resize an existing native group: blockId, complete ordered columnIds (2-3), expectedRevision, required widths (fractions or null reset). |

Changes show at once to people who have the page open.

Markdown understood: headings (`#` to `####`, deeper ones as `####`), paragraphs, **bold**, *italic*, ~~strike~~, `code`, links, bulleted,
numbered and to-do lists (`- [ ]`, `- [x]`, nested by indentation), quotes, code blocks with their language, tables,
images (`![alt](https://…)`), dividers (`---`), and what Nootion writes when it exports a page: callouts
(`> [!note] …`, `> [!warning] …`, or a quote starting with an emoji, `> 💡 …`), toggles (`<details><summary>Title</summary>`
then the hidden blocks, then `</details>`), highlights (`==text==`), underline (`<u>text</u>`), line breaks (`<br>`) and
equations (`$x^2$`, `$$…$$`). Links and images must point to `http(s)://`, `mailto:` or the server's files
(`/api/attachments/…`).

The JSON form takes the editor's blocks only (toggles, callouts, columns, dates, links to pages…); read a page's
`content` to see how they are written. A date with a reminder keeps it only if the reminder is yours. A person is
`{ "type": "userMention", "attrs": { "id", "userId", "name" } }`: they are told once per `id`, the mention being yours.

A synced block is `{ "type": "syncedBlock", "attrs": { "sourceId" } }`: the same blocks shown in several pages. Its
content lives in a hidden page of its own (kind `block`, under the page where it was made), read and written like any
page's (`/api/pages/:sourceId/content`), with the access of that page. In the Markdown of a page, synced blocks are
written out as their content, or as "No access to this content" when you can't read it.

| Request | What it does |
| --- | --- |
| `POST /api/pages/:id/synced-blocks` (native session) | Makes a synced block in the page: `{ "content"?: [ …blocks ] }` (an empty line when missing). Answers `{ "id" }`; add `{ "type": "syncedBlock", "attrs": { "sourceId": id } }` to the content of the pages that show it. |
| `GET /api/synced-blocks/:id` (native session) | `{ "block": { "id", "host", "role", "locked", "content", "pages" } }`: where it lives, its content and the pages (you can read) that show it. 404 without access. |
| `GET /api/synced-blocks?q=` (native session) | Synced blocks you can read whose text or page title matches, latest first: `{ "blocks": [{ "id", "host", "preview", "updatedAt" }] }`. |

### Linked views, widgets and layout

These native routes operate on the physical host page and authorized sources, not arbitrary block JSON or rows. See [linked views](MCP.md#linked-database-views), [widgets](MCP.md#dashboard-widgets) and [layout](MCP.md#dashboard-layout) for exact identities, placement, matching retries, partial settings, role/lock rules and calculated rendering semantics. Insertion uses an unlocked host editor and source viewer; linked-tab editing follows native host/source ownership, widget patches require read access to all old/new sources. Read-only token writes are refused. Invalid input/reference 400, read-only 403, inaccessible 404, stale/conflicting/ambiguous identity or placement 409, locked host 423. Responses describe configuration and addresses, not evaluated chart/progress values or source rows. These linked-view, widget and layout routes do not relocate blocks, perform generic block writes or mutate source data. The separate guarded logical block-edit operations have their own limits (see [MCP editing blocks](MCP.md#editing-blocks)). Deleting a block needs the page editor only; changing a widget's kind follows the same source rules as a patch.

Map blocks (Map plugin): `GET`, `POST` and `PATCH /api/pages/:id/map-blocks`, described with the [MCP tools](MCP.md#maps). `PUT /api/pages/:id/content` and `/section` take `keepMapBlocks: true` to refuse a rewrite that would remove one. `GET /api/databases/plugin-types` answers `{ "place": boolean }`.

## Databases

A database is a page of kind `database`; its rows are pages of kind `row`, with cell values and content.

| Request | What it does |
| --- | --- |
| `GET /api/databases` | Databases you can read. |
| `GET /api/databases/:id` | Its columns (`properties`: `id`, `name`, `type`, `config` with select options), views, and all rows. |
| `GET /api/databases/:id?page=…&block=…` | The same database as shown in a linked view: `views` are those of the block `block` (its `linkId`) in the page `page`, made from the database's first view the first time. With `view` (a view ID, or empty for the first one), optional `shown` (1-500, default the view's `rowLimit`) and `tz` (the reader's IANA time zone), a table, list or gallery view with a `rowLimit` and no sub-items is answered as a slice: `rows` are its first `shown` rows after its filters and sorts (in a grouped table, the first `shown` of each group), `related` only what they link to, and `slice` gives `viewId`, `shown`, `total` (rows the view shows), `rowCount` (readable rows), `calcs` (its column calculations over all `total` rows) and, grouped, `groups` (by group key: `count` and `calcs`). A view whose filters, sorts or grouping read dates is sliced only when `tz` is the server's time zone. Other views get every row. |
| `POST /api/databases/:id/query` | Rows filtered and sorted, a page at a time (below). |
| `POST /api/databases` | Creates one: `{ "workspaceId", "parentId": null, "title" }`. |
| `POST /api/databases/:id/rows` | Adds a row: `{ "values": { … }, "icon"?, "markdown"? (or `content`), "after"? }`. `icon` (an emoji, or `null` for none) replaces the template's icon. With `after` (a row id, or `null` for first), the row is placed right after that row instead of last. |
| `POST /api/databases/:id/image-imports` | Copies images from addresses into rows: `{ "items": [{ "rowId", "url", "propertyId"?, "name"?, "operationKey" }] }` (1-100). Each item runs with the caller's rights on its row and is reported on its own; see [MCP.md](MCP.md) (`import_images_from_urls`) for the rules, codes and replay. 20 calls a minute per client address. |
| `POST /api/databases/:id/cover-imports` | Sets row covers in bulk: `{ "items": [{ "rowId", "attachmentId" \| "url", "name"?, "coverPosition"?, "operationKey" }] }` (1-100, each row once). Same rules as `image-imports` for addresses; see [MCP.md](MCP.md) (`set_page_covers`) for the codes and replay. 20 calls a minute per client address. |
| `POST /api/databases/:id/rows/match` | Read half of an upsert: `{ "constraintId", "values": { … }, "icon"? }` answers which row holds the key of that unique constraint: `{ "match": "none" }`, `"unchanged"` or `"changed"` (with `rowId`, and for `changed` the `patch` to send, key cells left out), `"empty_key"`, `"ambiguous"` or `"not_editable"`. Writes nothing; needs the editor role. The `upsert_database_rows` tool creates with `POST …/rows` or patches with `PATCH …/rows/:rowId` after it. |
| `PATCH /api/databases/:id/rows/:rowId` | Changes cells: `{ "values": { … }, "icon"? }` (cells not named stay as they are; `null` empties one; an omitted `icon` keeps the row's icon, `null` clears it). |
| `POST /api/databases/:id/rows/apply-template` | Applies a row template of the database to existing rows: `{ "templateId", "rowIds": [...] }` (up to 1,000). Its content and subpages are added to each row (after the content already there), and its cells fill only the empty ones; the row keeps its title, icon and cover when it has them. Answers `{ "applied", "skipped" }`: locked rows, rows you can't edit and rows where a value that must stay unique would repeat are skipped (`403` or `409` when none could be changed). |
| `POST /api/databases/:id/rows/:rowId/duplicate` | Copies a row (cells, content, subpages, files) right after it. |
| `POST /api/databases/:id/rows/:rowId/move` | Changes the manual order of the rows: `{ "after": rowId \| null }` (`null`: first). Views without a sort show this order. |
| `POST /api/databases/:id/rows/delete` | Moves rows to the trash: `{ "ids": [ … ] }`. |
| `POST /api/databases/:id/rows/update` | Sets one column on several rows: `{ "ids": [ … ], "propertyId", "value" }` (`null` empties it). Multi-select, relation and person columns also take `"mode": "add"` or `"remove"`, to add options, related rows or people to each row's own or take some away (a two-way relation follows on the other side). Nothing changes if any row can't be. |
| `POST /api/databases/:id/properties` | Adds a column: `{ "name", "type", "config" }`. `PATCH`/`DELETE …/properties/:propId` change or remove one. A currency column without `config.currency` takes the default currency of your account (`defaultCurrency` in `GET /api/auth/me`, changed with `PATCH /api/auth/me`). `PATCH`/`DELETE …/properties/:propId` change or remove one. With `"dryRun": true` in the body, `PATCH` changes nothing and answers how many cells a change of type or of options would empty (`cleared`) or convert (`converted`); `DELETE …?dryRun=true` answers how many rows have a value the deletion would erase (`cleared`) and the paired column it would delete too (`alsoDeletes`). |
| `GET /api/databases?includeBulkContract=true` | Fresh authorized database list and bulk capability (no-store). |
| `POST /api/databases/:id/bulk-operation-ids` | Issues nonrenewable operation IDs for new bulk writes; no reservation. |
| `GET /api/databases/:id/bulk-receipt-capacity` | Advisory caller/database receipt counts; database viewer required. |
| `POST /api/databases/:id/bulk-receipts/status` | Read-only status of the caller's own receipts by `operationIds` (1-`maxItems`); database viewer required, allowed to read-only tokens; never reserves. |
| `GET /api/databases/:id/rows/:rowId` | Exact row read, including individually shared rows; opt-in file membership and revision. |
| `PATCH /api/databases/:id/properties/:propId` | Changes native property settings. |
| `POST /api/databases/:id/properties/:propId/convert` | Converts a column's type with a mapping: `{ "type": "text"\|"number"\|"select"\|"multi_select", "mapping"?, "unmatched"?: "keep_as_option"\|"clear"\|"refuse", "confirm"? }`. Allowed: text → select or number, select → text or multi-select, multi-select → select, number → text. `?dryRun=true` (or `…/convert/preview`, allowed to read-only tokens) changes nothing and reports `targets`, `unmatched` (with row counts), `lossyRows`, `resultingOptions`, `dependents` (formulas and rollups, which block apply) and `views` (whose conditions are adapted, which needs `confirm`), plus `blocked`, the reason an apply would be refused. An apply keeps a snapshot (last five per column) in the same transaction. |
| `PUT /api/databases/:id/unique-constraints` | `{ "constraints": [{ "propertyIds": [1-3 ids], "caseInsensitive"?, "trim"? }] }` replaces the database's unique constraints (at most 5; text, number, select, URL, email or phone columns). `409 unique_duplicates` with `details: { groups, total }` while rows already share a value. The database read returns `uniqueConstraints`. A row write (`POST`/`PATCH …/rows`, bulk included) that repeats a value answers `409 unique_violation`, naming the constraint and the conflicting row. |
| `POST /api/databases/:id/properties/:propId/restore` | Puts back the latest snapshot (type, options, cells, and the view conditions the conversion adapted that nobody changed since). `409` when the type or options changed since, or rows were filled in after the conversion (`{ "confirm": true }` clears them). |
| `POST /api/databases/:id/properties/:propId/merge-options` | `{ "from": [option], "into": option }` on a select or multi-select, each option an id or a name (case and accents ignored; a name shared by several options is refused, an unknown one is refused with the available options): moves the cells, removes the merged options and rewrites the views' filters, conditions and collapsed groups that named them. `409` while a formula or rollup reads the property and rows use a merged option. |
| `DELETE /api/databases/:id/properties/:propId` | Removes a property (REST; not exposed by MCP). |
| `PUT /api/databases/:id/structure` | Enables/disables native subitems or dependencies. |
| `POST /api/databases/:id/templates` | Creates an empty row template. |
| `PUT /api/databases/:id/default-template` | Sets/clears the default row template. |
| `POST /api/databases/:id/views` | Creates a native view. A `map` view (also on linked views) needs the Map plugin and a column with coordinates, and takes `mapRadius` (5, 20, 50, 100, 300, or 0 for anywhere). `"sourceId"` (a database of the same space you can open) adds a tab showing that other database; `"newSource": { "title" }` makes a new database next to this one for it. Such views come in `views` with `source: { id, title, icon }`, only for people who can open that database; their `config` names its columns, and `POST /api/databases/<source>/query` or `…/export` take their `viewId`. |
| `PUT /api/databases/:id/views/order` | Puts the views in a new order: `{ "viewIds": [ … ] }`, every view of the database (or of one linked view) you can see once (tabs of databases you can't open keep their place, at the end). A view's tab icon is `config.icon` (an emoji, `lucide:<name>` or an uploaded icon), changed with `PATCH …/views/:viewId`. |
| `PATCH /api/databases/:id/views/:viewId` | Updates native view settings. Use `configPatch` for an atomic shallow merge or legacy `config` for replacement (mutually exclusive). `markImportReviewed: true` (alone or with other settings, applied last) confirms an imported view's current settings and clears its import warning (`importState` reads `converted`); a no-op for a view that was not imported. Linked views take the same flag on `PATCH /api/pages/:id/linked-database-views/tabs`. |
| `GET /api/databases/:id/views/:viewId/rows/:rowId/preview?revision=…` | Streams the current selected original raster using fresh private session-scoped database evidence. Not available to API tokens or public pages. |
| `GET /api/databases/:id/views/:viewId/bodies?rows=a,b` | Bodies of 1 to 10 rows for a list or gallery view whose `bodyPreview` is set: `{ "rows": { "<id>": { "content", "truncated" } \| null } }`, editor JSON read live, cut to `bodyPreviewBlocks` for excerpts, synced blocks inlined only when readable. Missing, trashed, unreadable and other databases' rows answer `null`. |
| `DELETE /api/databases/:id/views/:viewId` | Removes a native view (REST only). |
| `GET /api/databases/:id/export` | Exports authorized database/view rows (CSV, or JSON with `format=json`). With `format=nootion`, a lossless zip that can be imported again (below). |
| `POST /api/databases/:id/export-urls` | A short-lived, single-use download address for the lossless zip (below). |
| `POST /api/databases/import` | Imports a lossless zip as a new database (below); `?dryRun=true` only reports. |
| `POST /api/databases/:id/import` | Imports CSV under native editor/structure validation. |

### Lossless export and import

`GET /api/databases/:id/export?format=nootion` (viewer role) returns a zip in the format `nootion-database/v1`, for keeping a database before a risky change. It holds two entries:

- `database.json`: `format`, `exportedAt`, the database (`id`, `title`, `icon`, `description`), `properties` (id, name, type and settings, in order; formulas and rollups as definitions only), `views` (the database's own, with their settings; a view that names a particular row through a relation identity filter is left out), `uniqueConstraints`, `files` (references to files in file cells: row, property, attachment id, name, size and SHA-256, never the bytes) and `counts.rows`.
- `rows.jsonl`: one row per line, `{ "id", "title", "icon", "position", "values" }`, with the stored cell values by property id. Relations name rows by id. Computed cells (formulas, rollups, creation and edit times and authors) are not stored: they are computed again. The text of a row's page and its cover are not part of this version.

Rows and relation targets the caller cannot read are left out. Each export is audited as `export.database`.

`POST /api/databases/:id/export-urls` (viewer role; `{ "expiresInSeconds"?: 30 to 900, default 300 }`) answers `{ "url", "method": "GET", "filename", "expiresAt" }`. The address is single-use, expires, needs no session (the secret in it is the only credential, stored hashed and hidden from logs), and serves the export with the issuer's rights at that moment. Read-only tokens may ask for one.

`POST /api/databases/import` (`?dryRun=true` to only report) takes `{ "attachmentId", "workspaceId", "parentId"?, "title"? }`: the zip must first be attached to a page the caller can read (an upload address from `POST /api/pages/:id/upload-urls`, or the page's attachments), and the caller needs the right to create a database where it goes. It always creates a **new** database, never merges into an existing one, and gives new ids to its properties, views and rows; relations inside the file follow the new row ids. The answer is `{ "report" }` with `databaseId` (null on a dry run), `counts`, `relations` (`inside`, `outside`, `missing`, `oneWay`, `missingSamples`), `dropped` (`files`, `people`, `invalid`, `badLines`, `samples`) and `blocking`:

- A relation to another database that still exists keeps its rows by id and becomes one-way in the new database (the twin column of the other database is untouched). A relation to a database that is gone, or that the caller cannot read, blocks the import (400 `import_blocked` with the report in `details`).
- Relation cells that name rows which no longer exist, or that the caller cannot read, are left out and counted in `relations.missing`; they are never invented.
- Files are not restored (only references were exported); people who no longer exist, and values that do not fit their column, are dropped and counted.
- A file that is not an export is refused with 400 `bad_export_file`. Limits: 200,000 rows, 500 properties, 200 views.

### Cell values

`values` is keyed by column id **or name** (any case). A select option may be given by its id or its name.

| Column type | Value |
| --- | --- |
| `title`, `text`, `url`, `email`, `phone` | `"text"` |
| `number`, `currency`, `percent` | `12.5` |
| `checkbox` | `true` / `false` |
| `date` | `{ "start": "2026-11-15", "end": null }`; with a time: `{ "start": "2026-11-15T09:00" }` |
| `select`, `status` | `"Done"` (option name or id) |
| `multi_select` | `["Urgent", "Home"]` |
| `person` | `["<user id>"]` |
| `relation` | `["<row id>"]` |
| `file` | `[{ "id": "<attachment id>", "name": "bill.pdf" }]` |
| `created_time`, `last_edited_time`, `created_by`, `last_edited_by`, `unique_id`, `rollup`, `formula` | Read only. |

Rows read back have `values` keyed by column **id**, with option ids: `GET /api/databases/:id` (or the query's
`properties`) gives the names.

### Nested calculation semantics

Formula and rollup values are computed on read, not stored. Formula dependencies, including a formula that reads a rollup, may be evaluated through up to eight relation hops. Cycles are detected by native row/property identity; traversal also has a 32-active-computed-cell recursion limit and a 100,000-unit dependency-work budget per computed cell (property reads, relation members and page resolution). These bounds apply to native dependency resolution, not to the total number of rows or a guarantee of formula wall-clock latency. Existing formula language and serialization remain unchanged.

A rollup may target another rollup: the values of that rollup on the related rows are combined again with a count, sum, average, median, min, max or range (show original, latest, earliest and distinct values are refused there). The chain may be up to eight rollups deep; a loop is refused when the property is saved, and the error names the rollups involved. A rollup cannot target a relation.

Rollup options: `rollupFilter` (a filter rule or a filter group, the same shape as view filters, without relation identity operators) keeps only the related rows that match (options of a select, multi-select or status condition may be given by name, as in `query`: they are saved as ids, and a name no option has is refused with `400`); formula and rollup columns of the related database can be filtered on. `latest_value` and `earliest_value` return the target value of the related row with the latest or earliest `rollupDateProperty` (a date, created/edited time, or a formula or rollup returning a date); rows without that date are skipped and the first row in relation order wins a tie. `unique_values` lists each distinct value once. Properties a rollup filters on or orders by cannot be deleted while it uses them. `POST /api/databases/:id/query` also returns `rollupTargets` (the property each rollup reads, to name the options a list rollup shows) when the database has a rollup.

Formula helpers: `coalesce(a, b, …)` returns the first non-empty argument (or empty); `ifEmpty(value, fallback)` returns the fallback when the value is empty; `divide(a, b)` returns empty when either side is empty or the divisor is zero, while the `/` operator keeps its division-by-zero error. A type error raised while reading a column through `prop()` names that column. Formulas may set `formulaFormat: "percent_ratio"` to show a ratio as a percentage (0.25 shows as 25 %); `percent` keeps the 0-100 scale.

A configured rollup whose dependency fails returns null rather than a partial or zero result; a formula reading that failed dependency returns its existing error result. Unconfigured rollups remain empty, and a valid sum over an empty relation remains zero. Native authorization applies at every hop. Evaluating a configured relation to an unavailable database fails uniformly, even if its stored membership is empty; it is not a valid empty relation. Direct relation readback still redacts unavailable memberships to null, without exposing target details; authorized relation membership retains historical live-row filtering. Direct relation metadata is not expanded into a transitive catalogue. Conditional database refresh includes readable nested dependency databases; if the bounded dependency fingerprint is incomplete (more than 128 databases), a stale 304 is not served.

### Query

```json
POST /api/databases/:id/query
{
  "filters": [{ "propertyId": "Status", "operator": "is", "value": "To do" }],
  "filterMode": "and",
  "sorts": [{ "propertyId": "Due", "direction": "asc" }],
  "limit": 100,
  "cursor": null
}
```

All fields are optional. `viewId` uses a view's filters and sorts instead. `search` (up to 200 characters) keeps the filtered rows where every word is found in the title, a text, URL, email or phone cell, or a chosen option's name, ignoring case and accents, like a view's search box. Columns are named by id or name. A view's saved filters and format rules may also name select, status and multi-select options by name; the server stores their ids.
The answer is `{ "rows", "total", "nextCursor", "properties", "people", "related" }`: pass `nextCursor` (opaque; it
resumes after the last row returned) as `cursor` for the next rows, until it is `null`. Numeric offsets are still accepted.
`calc` (`{ "propertyId": id or name, "fn": "sum" }`; `propertyId` null with `count_all` counts rows) answers `{ "total", "calc" }` instead of rows: one calculation, as a table's column calculation, over all the filtered rows (`calc` is null when there is no row, 400 `bad_calculation` when the column cannot compute it); `limit`, `cursor`, `sorts` and `columns` are then ignored. `columns` (ids or names) limits the properties and values returned. With `groupBy` (a property id or name) the answer is
`{ "total", "groupBy", "groups": [{ "value", "label", "count" }], "truncated" }` instead of rows; `limit`, `cursor`,
`sorts` and `columns` are then ignored. `limit` goes up to 1000. `measures` (1-5 items `{ "propertyId", "fn" }`, the calculations of `calc`, not together with it) adds the calculation of each to every group (`"measures": [{ "propertyId", "fn", "result" }]`, `result` null when no row) and a `"totals": { "count", "measures" }` over the distinct matching rows (a row in several groups through a multi-valued cell counts once there); without `groupBy` the answer is `{ "total", "totals" }`. A read-only token can query.

Operators, by column type:

| Type | Operators | `value` |
| --- | --- | --- |
| text, url, email, phone, title | `contains`, `not_contains`, `is`, `is_not`, `starts_with`, `ends_with` | text |
| number, currency, percent, unique_id | `eq`, `neq`, `gt`, `lt`, `gte`, `lte` | number |
| date, created/edited time | `is`, `before`, `after`, `on_or_before`, `on_or_after` | `"2026-11-15"`, or `today`, `tomorrow`, `yesterday`, `one_week_ago`, `one_week_from_now`, `one_month_ago`, `one_month_from_now` |
| date | `within` | `past_week`, `past_month`, `past_year`, `next_week`, `next_month`, `next_year` |
| checkbox | `checked`, `unchecked` | none |
| select, status | `is`, `is_not` | option name or id |
| multi_select | `contains`, `not_contains` | option name or id |
| person, created_by, last_edited_by | `contains`, `not_contains` | user id, or `me` for you |
| relation, file | `contains`, `not_contains` | text found in a linked row's title or a file's name |
| relation only | `contains_id`, `not_contains_id` | exact native target row UUID |
| all | `is_empty`, `is_not_empty` | none |

#### Exact relation membership

Use `contains_id` and `not_contains_id` only on a relation property, with one live target row UUID from its configured database. The target need not already occur in the relation. Negative membership includes empty relations. The legacy title/filename operators remain unchanged. A missing, malformed, deleted, wrong-database or inaccessible reference fails the entire query, including OR branches and pagination, rather than becoming an empty or unrestricted result. Saved view writes use property IDs; an inaccessible saved identity is projected as `value: null`, not silently removed. Repair or remove the rule explicitly; do not write back a redacted configuration.

Native single-space sync of relation-identity views (GET /api/sync/:workspaceId/changes and POST /api/sync/:workspaceId/push; attachment bytes use PUT /api/sync/:workspaceId/attachments/:id) requires explicit peer support (`relationIdentityFilters=1` on pull, echoed as `true`, and `relationIdentityFilters: true` on push). The source, linked host (when applicable) and target must be authorized within the replicated space. An incompatible or unavailable identity view rejects its affected batch without advancing the cursor or transmitting a redacted canonical view. Legacy-only batches keep their existing contract. This can block a replica until the reference is repaired or the peer upgraded; it does not retroactively revoke previously downloaded offline data.

Every `/api/sync/…` request says which editor blocks the caller knows, in the `x-nootion-content-version` header (the
server answers with its own). A caller that sends none, or an older one, gets `426 app_outdated`: desktop apps and
scripts that sync with a token have to be updated with the server.

### File property readback

`POST /api/databases/:id/query` accepts optional `includeFileProperties: true`.
For each authorized returned row it adds `fileProperties`, keyed by native
file property ID, with `{ name, files }`. Each complete ordered array contains
only `{ id, name }` pairs from the stored cell whose attachments belong to that
row; empty cells are `[]`. Native file value validation (at most 50 entries,
UUIDs and 255-character names) also applies. Invalid or unavailable membership
is `null` for the entire affected cell. This opt-in projection does not replace existing native
row values, expose upload inventory or change default REST responses.

`GET /api/databases/:id/rows/:rowId` is the existing exact row read, requiring
viewer permission on the row, not necessarily its database. It accepts optional
query parameters `includeFileProperties=true` and `includeRowRevision=true`
to add the same file projection and the existing opaque guarded-update revision
(the latter for actual rows, not templates). Both use the original scoped
bearer and native permissions. See [MCP file handling](MCP.md#file-properties-and-attachments).

### Bulk row receipts

Existing POST rows and PATCH row routes accept token-only `bulkOperation: {operationId, expectedRevision?, conflictPolicy?}`; create accepts values and optional Markdown, update only values/guard. Each attempted item is one native authenticated request, including replay. Native scope, roles, locks and limiter apply. Opt-in responses carry compact bulkReceipt (and row.id when authorized); defaults remain unchanged. Query and exact row read may return opaque revision. See [MCP bulk behavior](MCP.md#bulk-rows-and-receipts) for discovery, guards, statuses, bounds and retry.

Fresh `GET /api/databases?includeBulkContract=true` returns the authorized list plus bulkContract, Cache-Control no-store. POST bulk-operation-ids takes bounded `{targets:[{kind:"create"},{kind:"update",rowId}]}`, returns ordered nonrenewable IDs/version/advisory expiresInMs and requires write token plus current native database/row editor. No row/reservation is created. Writes accept canonical V2 IDs or normalized retained legacy UUIDs only. Absent legacy, retired, wrong-scope/invalid ID or closed admission => typed 409; malformed encoding => 400. Never use a fresh UUID in V2.

The capacity endpoint exposes only caller/database counts and advisory available, not instance occupation. Native **administrative session only**, not API/OAuth tokens or MCP:
- `GET /api/admin/bulk-receipts`: aggregate counts.
- `POST /api/admin/bulk-receipts/compact`: confirm:true, at most one audited 250-row batch when explicitly enabled.
- `POST /api/admin/bulk-receipts/close-unknown`: exact user/database/operation reference, reason (outcome_unverifiable or partial_effects_reconciled), acknowledgeUnknownEffects:true, priorExecutorStopped:true; requires current native editor access and a prior stopped boot. No automatic closure, row mutation or external effect.

Additive migrations 0051/0052 preserve legacy receipts. New absent UUIDs are irreversibly refused after transition. See [receipt lifecycle](downstream/RECEIPT-LIFECYCLE.md) for capacity, retention, unknown closure, native deployment and recovery limits. No operation authority follows from documentation.

## Files

| Request | What it does |
| --- | --- |
| `GET /api/pages/:id/attachments` | Lists the page's attachments, oldest first: `{ "attachments": [{ "id", "filename", "mimeType", "size", "url", "createdAt" }] }`. Needs read access. |
| `POST /api/pages/:id/attachments` | Uploads a file (`multipart/form-data`, field `file`): `{ "attachment": { "id", "filename", "url" }, "sha256" }`. It is not shown in the page until its `url` is put in the content (`![photo](/api/attachments/…)`) or in a file column; `?insert=true` appends it to the end of the page instead, a sound as an audio block (not for databases, 400). A locked page refuses it (423). |
| `POST /api/pages/:id/upload-urls` | Issues a single-use upload address for an editor of the page (optional `expiresInSeconds`, 30-900, default 300; optional `insertIntoPage`, fixed at issuance, appends the uploaded file to the end of the page): `{ "url", "method", "field", "maxBytes", "expiresAt" }`. `POST` one file to `url` (`multipart/form-data`, field `file`) with no other credential: the answer is the same. The address works once, and the server accepts 30 uploads a minute per client address (`UPLOAD_RATE_LIMIT`); each person may hold 20 unused addresses (`UPLOAD_URLS_MAX`); unknown, expired and used addresses, and ones whose issuer lost edit access, all answer 404. It is meant for command-line clients: a cross-origin browser request is refused. Read-only tokens cannot issue one. |
| `GET /api/attachments/:id` | Downloads it (`?download` to save it under its name). |
| `DELETE /api/pages/:id/attachments/:attachmentId` | Deletes an attachment of the page for good, with its file: `{ "ok": true, "deleted": { "id", "filename" } }`. Needs edit access; a locked page refuses it (423). While anything still shows it (the cover, content or file cell of any page, trashed and open ones included, a template, a site image…), it answers `409 attachment_in_use`, naming the pages you can see. Saved versions are not checked. |
| `PATCH /api/attachments/:id` | Renames it (an editor of its page; `423` while the page is locked; API tokens need write access): `{ "filename": "Lease 2026" }`. The extension stays, added back when left out; an empty name answers `400`. Blocks that showed the file under its old name, in pages you can edit, take the new one. Answers `{ "attachment": { "id", "filename", "url" }, "blocks" }` (blocks renamed). |
| `DELETE /api/attachments/:id` | Deletes it for good, row and stored file (an editor of its page; `423` while the page is locked). `?page=<id>`: the page you delete it from, whose blocks and file cells showing it go with it. Answers `{ "deleted": true, "blocks", "cells" }`, or `409` `file_in_use` while anything else still shows it, with `"pages": [{ "id", "title", "trashed" }]` (those you can see) and `"elsewhere"` (other uses). Older versions of pages don't block this deletion. Separately, the native sweep deletes files that nothing shows, saved versions included, for seven days by default; `UNUSED_FILES_DAYS` changes the delay or disables it (see [Deployment](DEPLOYMENT.md)). |
| `GET /api/attachments/:id/pdf` | An attached PDF and its highlights: `{ "pdf": { "attachmentId", "pageId", "filename", "url", "canAnnotate", "highlights": [{ "id", "page", "rects", "text", "color", "threadId", "authorName" }] } }`. Rectangles are fractions of the page's width and height. |
| `POST /api/attachments/:id/highlights` | Highlights words of a PDF (the "commenter" role on its page): `{ "page": 3, "rects": [{ "x": 0.1, "y": 0.2, "w": 0.5, "h": 0.02 }], "text": "…", "color": "yellow" }` (`yellow`, `green`, `blue` or `pink`). |
| `PATCH /api/pdf-highlights/:id` | Changes its colour: `{ "color" }`. Its author, or an editor of the page. |
| `DELETE /api/pdf-highlights/:id` | Deletes it; a comment thread it started stays on the page. |
| `POST /api/pdf-highlights/:id/quote` | Quotes it at the end of another page you can edit: `{ "pageId" }`. The words go in a quote, followed by a link back to the passage. |

## Automations

"When something happens to a row, run steps on it." Steps are the same as buttons' (see the `ButtonStep` type in
`packages/shared/src/buttons.ts`), without "open". They run as the person who last saved the automation, and what
they change doesn't set off other automations. Managing them needs the "editor" role on the database; reading them needs the "viewer" role.
A page that isn't a database has automations too, with the `page_added` trigger only.

An automation saved with a token runs as you, but only within the token's spaces: its rows, formulas,
calculations and templates read nothing else, and a run that needs more fails. Its steps may only name databases,
pages and templates in those spaces (404 otherwise), and may not add or change a webhook
(`403 automation_out_of_scope`); one a person set up stays if written back unchanged. Saving it again in the app
lifts the limit.

| Request | What it does |
| --- | --- |
| `GET /api/databases/:id/automations` | The database's automations, each with its latest `runs` (5 by default, `?runs=20` for all kept): `at`, `rowId`, `rowTitle`, `error` (null when it went well), `status` (`ok`, `error` or `skipped` when nothing was left to run) and `durationMs` (null for runs from before it was recorded). Readers of the database may list them, with webhook addresses and bodies hidden; changing them needs the "editor" role. |
| `POST /api/databases/:id/automations` | Creates one: `{ "name"?, "enabled"?, "trigger", "steps" }`. |
| `GET /api/pages/:id/automations`, `POST /api/pages/:id/automations` | The same for a page (the inbox, for one). Signed-in session only: API tokens are refused. |
| `PUT /api/automations/:id` | Replaces it (same body). |
| `POST /api/automations/:id/enabled` | Pauses or resumes it: `{ "enabled": false }`. |
| `DELETE /api/automations/:id` | Deletes it. |

Triggers: `{ "type": "row_added" }`, `{ "type": "property_changed", "propertyId", "to": "Paid" or null }` (`to`: an
option's name, `"true"`/`"false"` for a checkbox, or a text; null for any change), and
`{ "type": "date_reached", "propertyId" }` (a date column: at its time, or at 9:00 for a day), `{ "type": "schedule", … }`,
and, for a page, `{ "type": "page_added" }` (a page created, captured into the inbox or moved under it; the steps act
on that page).

A `webhook` step with `"sign": true` carries Standard Webhooks headers (`webhook-id`, `webhook-timestamp`,
`webhook-signature`) made with the server's signing secret, which administrators manage with
`GET`, `POST` (a new one) and `DELETE /api/admin/webhook-secret`.

## Public forms of databases

A database can have one public form: people without an account answer its questions, and each answer becomes a row,
added as the person who made the form (with their rights, which are checked at each answer). Each question fills a
column; people, files and relations can't be asked. A question may be asked only when an earlier answer says so.
Managing the form needs the "editor" role on the database. Administrators turn forms off with the `databaseForms`
setting (`PUT /api/admin/settings`).

| Request | What it does |
| --- | --- |
| `GET /api/databases/:id/form` | `{ "form": { "token", "url", "config", "accepting", "responses", "hasPassword", "expiresAt", "expired" } or null, "available" }`. |
| `PUT /api/databases/:id/form` | Makes the form (its first questions: the columns that can be asked) or changes it: `{ "config"?, "accepting"?, "password"?, "expiresAt"? }`; fields left out keep their value. |
| `DELETE /api/databases/:id/form` | Removes it; the rows it made stay. |
| `GET /api/database-forms/:token` | The form as visitors get it (no account needed). |
| `POST /api/database-forms/:token` | Sends an answer: `{ "answers": { "<column id>": value }, "now": "2026-12-11T14:30" }`. Options by id, dates as `2026-12-19` or `2026-12-19T19:00`, checkboxes as `true`/`false`. |
| `POST /api/database-forms/:token/unlock` | Takes the form's password: `{ "password" }`. |
| `GET /api/admin/database-forms` | The server's forms (administrators). |

`config`: `{ "title", "description", "submitLabel", "questions": [{ "propertyId", "label", "help", "required",
"condition": { "propertyId", "op": "is" | "is_not" | "filled" | "empty", "value" } or null }], "thanks": { "title",
"message", "again", "redirectUrl" } }`. The visitor's form opens at `/form/<token>`, and can be shown in another site
with an `<iframe>`.

## Recurring templates

A page template or a row template can make a new page (or row) by itself on a schedule. Setting it needs the
"editor" role on the template; the pages are made as the person who last saved the schedule, titled with the
template's title and the day ("Weekly review - 2 Nov 2026").

| Request | What it does |
| --- | --- |
| `GET /api/pages/:id/recurrence` | The template's schedule, with `nextRunAt`, `lastRunAt` and `lastError`; null if it doesn't repeat. |
| `PUT /api/pages/:id/recurrence` | Sets it (see below). |
| `DELETE /api/pages/:id/recurrence` | Stops it. |

A schedule saved with a token makes its pages and rows within the token's spaces only.

The body: `{ "frequency": "daily" | "weekly" | "monthly", "interval": 1, "weekdays": [1, 4], "monthDay": 1,
"time": "08:00", "timeZone": "Europe/Paris", "startDate": "2026-11-02", "parentId", "dateProperty", "enabled" }`.
`weekdays` (0 = Sunday) is for weekly schedules, `monthDay` for monthly ones (the last day of shorter months).
A page template needs `parentId`, the page the new pages go in; a row template can give `dateProperty`, a date
column that gets the day of each run.

## Comments

Threads of comments on a page (not on databases), about a passage or the whole page. A comment's `body` is plain
text where `<@userId>` mentions someone (ids from `GET /api/users`). Reading needs access to the page; writing needs
at least the "commenter" role. A comment written with a token is marked with the token's name (`agent`), and so is a
thread resolved with one (`resolvedByAgent`): the app shows *via Claude* next to the person's name.

| Request | What it does |
| --- | --- |
| `GET /api/pages/:id/comments` | The page's threads, open ones first, each with its `comments`. |
| `POST /api/pages/:id/comments` | Starts a thread: `{ "body" }` on the whole page. (The editor also sends an `anchor`, positions in the live document.) `{ "body", "pdfHighlight" }` starts it on a highlight of a PDF attached to the page; the thread then has `pdf: { "highlightId", "attachmentId", "filename", "page" }`. |
| `POST /api/comments/threads/:id/replies` | Answers a thread: `{ "body" }`. Answering a resolved thread opens it again. |
| `POST /api/comments/threads/:id/resolve` | `{ "resolved": true }` or `false`. |
| `PATCH /api/comments/:id` | Changes your comment: `{ "body" }`. |
| `DELETE /api/comments/:id` | Deletes your comment; the last one of a thread deletes the thread. |

People mentioned, and the others taking part in a thread when it gets a reply, receive a notification (in the
app's Notifications, and on their devices when they turned notifications on). Notifications themselves
(`/api/comments/notifications`) are read in the app only: a token doesn't reach them, as they cover every space.

## Search

`GET /api/search?q=words&limit=20` searches titles, content, the values of database rows and attached files (PDFs,
scans) of the token's spaces: `{ "results": [{ "id", "title", "kind", "path", "snippet", "match"?, "updatedAt", "file"? }] }`.
A row is found by its cells as well as its title: searching `dupont` finds the invoice whose "Customer" is Dupont, with
the snippet `Customer: Dupont · Status: Paid` and `"match": "cells"`. Text, number, select, status, person, link,
e-mail, phone, file and ID columns are searched; computed ones (formulas, rollups) are not.

Filters, as more parameters (each optional; with filters and no `q`, the most recently changed pages that match):

| Parameter     | Keeps                                                                 |
| ------------- | --------------------------------------------------------------------- |
| `workspaceId` | pages of this space                                                   |
| `kind`        | `page`, `database`, `row` (database rows) or `file` (attached files)   |
| `databaseId`  | rows of this database (use the authorized database list)        |
| `authorId`    | pages created (files: added) by this person                           |
| `editedSince` | pages changed since a number of days (`7d`) or a date (`2026-01-31`)  |

Saved searches (native session), the user's own: `GET /api/search/saved`, `POST /api/search/saved` with
`{ "name", "query", "filters": { …the parameters above } }` (the same name replaces it), `PATCH` and `DELETE
/api/search/saved/:id`.

## Examples

Add a row to a to-do database, with a note in its page:

```sh
curl -X POST https://nootion.example.com/api/databases/$DB/rows \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{ "values": { "Name": "Change the boiler filter", "Status": "To do", "Due": { "start": "2026-11-15" } },
        "markdown": "Model **X200**, filter ref. F-12." }'
```

Append a line to a journal page:

```sh
curl -X POST https://nootion.example.com/api/pages/$PAGE/content \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{ "markdown": "- 21:30 Front door opened" }'
```

The open tasks due this week, in Python:

```python
import requests

API = "https://nootion.example.com/api"
headers = {"Authorization": "Bearer nt_…"}
res = requests.post(f"{API}/databases/{db}/query", headers=headers, json={
    "filters": [
        {"propertyId": "Status", "operator": "is_not", "value": "Done"},
        {"propertyId": "Due", "operator": "within", "value": "next_week"},
    ],
    "sorts": [{"propertyId": "Due", "direction": "asc"}],
})
for row in res.json()["rows"]:
    print(row["title"])
```

Gallery views support optional `previewPropertyId` (a file property ID, or `null` for the legacy preview: the row cover, else the first image of its body). In explicit file mode, the first eligible owned PNG, JPEG, GIF or WebP in file order is selected; missing, invalid, inaccessible or unsupported content shows a placeholder. File previews are private, online-only and uncached. Gallery views also take `imageFit` (`auto`, the default, shows the whole image only when its orientation differs from the frame's and otherwise fills it; `cover` always fills; `contain` always shows the whole image) and `previewAspect` (`auto`, the default, takes the orientation most of the view's first loaded previews have, the same for every card; `landscape`, 16:9; or `portrait`, 5:7). Ordinary and linked local views retain independent configuration. `configPatch` preserves omitted fields and replaces arrays; `config` retains its historical replacement semantics. List and gallery views also support `bodyPreview` (`none`, `excerpt` on both, `full` on lists) and `bodyPreviewBlocks` (1-20, default 3, for excerpts); an explicit mode another view type cannot show is refused, and a saved one stays dormant after a type change. Tables also support `groupHeaderCalcs` (default false): a grouped table repeats each group's column calculations in its header. Every view type takes `formatRules`, an ordered list of at most 20 conditional formatting rules `{ id, condition, target, style }` (a filter condition or group; `"row"` or `{ "cell": propertyId }`; a palette `background` and/or `text` color and/or a `badge` with an icon and an optional label of up to 20 characters). The first matching rule wins for a target, and a cell rule wins over a row rule for its cell; rules that name a deleted property are kept but not applied. Table, list, board, gallery and calendar views show them. Table, list, gallery, board and timeline views support `rowLimit` (1-500, or `null` for every row, the default): the rows the app shows before "Show more", after filters and sorts, per column on a board. Column calculations still cover every filtered row (each whole group in a grouped table), not only the rows shown. Calendar views refuse an explicit limit and keep a saved one dormant. It does not change `POST /api/databases/:id/query`, which pages with its own `limit` and `cursor`.

View settings may carry `filterGroup`, a tree of `{ "mode": "and" | "or", "children": [...] }` groups whose leaves are ordinary filters (each node is one or the other), nested up to 8 levels with at most 50 conditions. When set it replaces `filters` and `filterMode`; `simpleFilters` still apply on top. `null` removes it. With `configPatch`, setting a tree drops the flat `filters` and `filterMode`, and setting only `filters` drops the tree. Relation identity rules apply at every depth. `POST /api/databases/:id/query` keeps flat ad-hoc filters; `viewId` applies the view's tree.
