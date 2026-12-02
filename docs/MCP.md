# Connecting AI agents (MCP)

Nootion has a built-in [MCP](https://modelcontextprotocol.io) server, so that Claude or another AI assistant can
search, read and write your pages and databases, as you, within the spaces you choose.

- [Connecting Claude (claude.ai, desktop and mobile apps)](#connecting-claude)
- [Connecting Claude Code or another agent](#connecting-claude-code-or-another-agent)
- [What an agent can do](#what-an-agent-can-do)
  - [database schema tools](#downstream-database-schema-tools)
  - [bounded bulk row operations](#downstream-bounded-bulk-row-operations)
  - [lossless file property readback](#downstream-lossless-file-property-readback)
  - [attachment transfer](#downstream-attachment-transfer)
  - [views and charts](#downstream-views-and-charts)
  - [linked database views](#downstream-linked-database-views)
  - [database-backed dashboard widgets](#downstream-database-backed-dashboard-widgets)
  - [native dashboard layout](#downstream-native-dashboard-layout)
- [Keeping an eye on agents](#keeping-an-eye-on-agents)
- [For developers](#for-developers)

The server's address is `APP_URL` followed by `/mcp`, e.g. `https://mynootion.example.com/mcp`. It is shown in
**My account › AI agents (MCP)**.

## Connecting Claude

Claude's custom connectors work on claude.ai and in the desktop and mobile apps.

1. Nootion must be **reachable from the internet over HTTPS**: Claude connects from Anthropic's servers, not from your
   computer. Put Nootion behind an HTTPS reverse proxy or a tunnel (Cloudflare Tunnel, Tailscale Funnel…) and set
   `APP_URL` to that public `https://…` address (see [DEPLOYMENT.md](DEPLOYMENT.md)). The proxy must pass on `/mcp`,
   `/oauth/…`, `/api/…` and `/.well-known/…`, which it does when it forwards everything to Nootion.
2. In Claude, open **Settings › Connectors**, choose **Add custom connector**, give it a name and paste the server's
   address. No client id or secret is needed.
3. Claude opens a Nootion page (sign in if asked). Choose the spaces Claude may reach and whether it may only read or
   also write, then **Allow**.

The connection then shows in **My account › API tokens** as a *connected app*. Revoke it there to disconnect Claude at
once. Signing in again from Claude asks you again.

Behind the scenes this is OAuth 2.1 with PKCE and dynamic client registration: Claude registers itself, gets a code
once you allow it, and exchanges it for an access token that lasts an hour and that it renews by itself.

## Connecting Claude Code or another agent

Agents that let you set a header (Claude Code, scripts, most MCP clients) can use a **personal token** instead, and
work on your local network too, without HTTPS:

1. In **My account › API tokens**, create a token for the spaces the agent should reach, read only or read and
   write.
2. Add the server with the token. For Claude Code:

   ```sh
   claude mcp add --transport http nootion https://mynootion.example.com/mcp --header "Authorization: Bearer nt_…"
   ```

Agents that only know OAuth connect as Claude does above.

## What an agent can do

| Tool | What it does |
| --- | --- |
| `search` | Searches titles, content, values of database rows and attached files (PDFs, scans); filters: space, kind, database, author, edited since. |
| `list_spaces`, `list_pages` | The spaces it can reach, and the tree of pages and databases of one. |
| `read_page` | A page as Markdown, with its place in the tree; for a database row, its cell values too. |
| `list_databases`, `get_database` | Databases, and a database's columns, select options and views. Opt in to fresh bulk contract discovery. |
| `issue_bulk_operation_ids` | Issue bounded, nonrenewable V2 operation identities for newly intended bulk writes. |
| `get_database_schema` | Property IDs, types, positions and native configuration, without row values (downstream). |
| `download_attachment` | Reads an authorized attachment as bounded base64 chunks with SHA-256 (downstream). |
| `upload_attachment` | Uploads bounded base64 file bytes to a page or row (downstream). |
| `list_database_views`, `list_database_charts` | Reads native view configuration and top-level charts on a page (downstream). |
| `list_linked_database_views` | Discovers accessible linked database blocks, saved local views and placement revision (downstream). |
| `create_linked_database_view`, `add_linked_database_view`, `update_linked_database_view` | Inserts a linked block, adds local tabs or updates one local view (downstream). |
| `list_dashboard_layout` | Discover native physical layout and stable addresses without modifying content (downstream). |
| `create_dashboard_column_group` | Create two or three native columns at a guarded root position (downstream). |
| `list_dashboard_widgets` | Discovers accessible database-backed native widgets and a placement revision (downstream). |
| `create_dashboard_widget`, `update_dashboard_widget` | Inserts or patches one typed native widget without replacing the page (downstream). |
| `create_database_view`, `update_database_view` | Creates and configures ordinary database views (downstream). |
| `append_database_chart` | Appends a native dynamic chart to an authorized page (downstream). |
| `query_database` | Rows filtered and sorted, with their values by column name. |
| `create_page` | A new page, with its content in Markdown. |
| `capture_to_inbox` | Drops a quick note in your inbox, to file later. |
| `append_to_page`, `replace_page_content` | Adds to a page, or rewrites it (the previous content stays in its history). |
| `update_page`, `move_page`, `trash_page` | Renames, moves, or moves to the trash (from which you can restore it). |
| `create_database` | A new database with the columns asked for. |
| `create_database_property`, `update_database_property` | Creates typed properties, including two-way relations, rollups and formulas; renames or updates safe settings (downstream). |
| `add_database_row`, `update_database_row` | Adds a row (with its page content), or changes cells. |
| `add_database_rows`, `update_database_rows` | Bounded sequential creation or guarded patch of rows in one database; durable operation receipts (downstream). |

With read-only access, an agent only gets the reading tools. It acts as you: it can't reach what you can't, and its
changes show at once to people who have the page open. It can't delete anything for good, change sharing, public
links, your account or the administration.

### Downstream database schema tools

Use `get_database_schema` to obtain stable property IDs. Create properties with `databaseId`, `name`, `type`, optional `config`, and optional `twoWay` for relations. For example, a formula uses `config: { "expression": "prop(\"Score\") * 2" }`; a rollup uses the relation and target property IDs and `rollupFunction` (e.g. `sum`). Two-way relations return the reciprocal property ID in the native configuration.

Use `update_database_property` with `databaseId`, `propertyId`, and a new `name` or supported configuration fields. Existing settings are preserved when omitted. Deletion, type conversion, relation retargeting and option removal are not exposed. Read back the schema before retrying a creation; no atomic idempotency guarantee is provided. Native roles, token scopes, structure locks and API validation still apply.

For `unique_id`, `config.prefix` accepts up to 20 Unicode letters, numbers or underscores after trimming; an empty prefix is allowed. The MCP catalog describes this constraint without a Unicode regular expression for client portability. Native validation remains authoritative for creation and update.

### Nested native calculations

A formula may read a numeric rollup on its row; another database may roll up that formula. Direct rollup-of-rollup and rollup-of-relation targets are still rejected. Use the existing native relation/formula syntax, for example `prop("Groups").map(current.prop("Entries")).flat().unique().map(id(current))` to return distinct native row IDs, even when titles match. Deduplication of live pages uses row identity, not display title. Formula list readback remains a display list of strings, not a relation property: perform traversal and identity deduplication within the expression, before serialization.

Native permissions and token space scopes apply at every hop. Direct relation values retain their existing redacted membership projection; inaccessible related databases are not read. A formula evaluating a relation to an unavailable configured database returns a native error rather than an empty list or zero, regardless of stored membership. A configured rollup whose dependency fails (including an unavailable target, cycle, invalid numeric input or evaluation limit) is null in REST and omitted from MCP values; dependent formulas return the existing `kind: "error"` result. Do not interpret absence as numeric zero. A valid sum over an empty authorized relation is still zero. See [API calculation semantics](API.md#nested-calculation-semantics). No new tool or stored property type is introduced.

### Downstream bounded bulk row operations

Use `add_database_rows` with `databaseId` and `items: [{ operationId, values, markdown? }]`.
Use `update_database_rows` with `databaseId`, `items: [{ operationId, rowId, values, expectedRevision? }]`
and optional `conflictPolicy` (default `require_revision`; explicitly `unconditional_patch` for every item without a guard).
Use native row IDs, not titles. Use stable property IDs from `get_database_schema` or unambiguous native names.
Omitted cells stay unchanged, null clears a cell, supplied arrays replace cell membership. File membership must use
actual attachment IDs, not names guessed from the existing display projection. Creation then linking is a separate call;
no symbolic intra-batch references, upsert, deletion, moves, uploads or schema changes.

**Bounds:** 1–30 items, at most 256 KiB serialized UTF-8 argument bytes, 32 KiB per item, 16 KiB Markdown and
100 property keys per item. Duplicate operation keys (case-insensitive UUIDs), duplicate update row IDs, mixed guards
or oversized arguments fail before mutation. Execution is sequential. Stop starting new items after a 15-second soft
budget, connection closure, rate limit or uncertain outcome; the active native operation may finish after the budget.
Each attempted item still makes one native authenticated API request, including receipt replays; the API limiter is
not bypassed. Native templates and automations can add work; there is no hard wall-clock or downstream side-effect cap.

**Positive negotiation and identity:** Before each new bulk workload or resume, call
`list_databases({includeBulkContract: true})` on the actual authenticated connection. Default list output stays
an array; opted-in output is `{ databases, bulkContract }`. Require exactly
`{contractVersion:2, admissionMode:"v2_only", legacyReplay:"retained_only", identityFormat:"server_issued_v2", maxItems:30}`
before fresh dispatch. Missing/unknown/closed capability, stale connector catalogue or a trial mutation is not authorization.
Refresh on reconnect, schema refresh or mode change. No silent single-row fallback. Existing read-only clients may discover,
not issue. Database list can be empty for an individually shared row.

For 1–30 newly intended operations call `issue_bulk_operation_ids` with
`{ databaseId, targets: [{kind:"create"}, {kind:"update",rowId:"<row-id>"}] }` as appropriate.
It returns ordered `operationIds`, `contractVersion:2` and advisory `expiresInMs`. It creates no row or reservation;
the server binds each opaque canonical ID to principal/database/kind and exact update target. Persist the exact identity,
intent and request before dispatch. Never normalize, invent, wrap, renew or re-sign V2 IDs. Admission generations
last at most 24 running hours, and close earlier on restart. A retained UUID from the previous contract can still
replay case-insensitively; an absent UUID is permanently refused. Never use a fresh UUID on a V2 deployment.
Only an independently pinned pre-cutover V1 deployment retains the historical fresh UUID contract.

A response contains databaseId, ordered results (index, operationId, status, optional rowId,
historicalRevision, code, retryable), and summary counts. Native create assigns a separate row UUID. No whole-batch
transaction or rollback. The result is a historical receipt, not a current row read.

| Status | Recovery |
| --- | --- |
| committed | The native operation reached its completion boundary. Retain the receipt; no compulsory per-row readback. |
| replayed | The same operation was already confirmed; no mutation or automation is repeated. Historical revision may be stale. |
| rejected | This attempt made no row mutation (for example invalid value, inaccessible target); correct the input/authorization before retry. A previously confirmed operation may still exist if current access was revoked. |
| conflict | Reconcile a stale guard or changed request before using a fresh key for a newly intended operation. Capacity refusal requires an explicit maintenance decision, not a new key. Never overwrite blindly. |
| indeterminate | A reservation exists or the native outcome is unknown. Reuse the same key to check; do not generate a replacement creation key or replay a non-transactional side effect automatically. |
| not_attempted | This invocation did not start the item; earlier attempts may exist. Retry the same eligible identity only after rediscovery; never infer that it was never sent before. |

`query_database(includeRowRevision: true)` adds `revision` to authorized rows without altering the default read
projection; `read_page(includeRowRevision: true)` can obtain the same guard for an exact row. The guard hashes native row identity, stored editable state, lock and schema; comparison and patch share
one SQLite transaction. It detects different stored values even when timestamps match. It is not a revision of
related rows, external effects or all document history; ABA and indirect changes may not be detected. Reciprocal updates
can invalidate later guards. `historicalRevision` is the snapshot at the previous native completion boundary, not a
fresh query revision. A row shared individually can still be updated under native row-editor permissions without a
database-wide editor role; if the caller cannot query the parent, use the authorized exact `read_page` to obtain
a fresh guard. This does not confer database-wide read access. Use an explicitly authorized unconditional patch
only where an independent fresh guard is unavailable; the existing single-row write tools are unchanged.

The durable receipt key is scoped to authenticated user and database, not to an expiring access token. Replays
recheck current native permissions and relation access; inaccessible, moved or trashed rows cannot be recovered
through the receipt store. Same key and different request is a conflict after reservation. No title-based deduplication.
Receipt capacity remains 100,000 per instance and 10,000 per user/database. New reservations fail closed
at capacity; no new-key workaround. Terminal resolved receipts are retained for 90 credited running days by
default (configurable prospectively) and may be compacted only after irreversible namespace retirement.
Pending reserved/core receipts never age out. Retained exact replays keep the original historical semantics.
An absent retired ID never becomes admissible. It does NOT prove that the intent never executed.
Explicit administrative closure of an unresolved receipt returns `indeterminate/operation_reconciled_unknown`
while retained, never a fabricated success.

Absent legacy (`legacy_admission_closed`), inactive/expired (`operation_identity_retired`), invalid
(`invalid_operation_identity`), closed admission (`bulk_admission_closed`) or explicit recovery gate
(`recovery_hold`) stop ordered dispatch. These results have `retryable:false`; remaining items are
`not_attempted` with `previous_identity_refused`, `admission_closed` or `recovery_hold` as applicable.
Malformed envelopes fail before dispatch. Existing stale-revision conflicts, budget/rate and unknown-outcome
semantics are unchanged. An offline hold is not a reachable MCP status service; transport loss is unknown.
This is not a queue or distributed transaction coordinator.

Creation reserves the row ID before template copy. Core row/twin changes and the core receipt marker are transactional;
default template copying, unique IDs, collaborative Markdown and automations still have native separate boundaries.
A pending receipt is conservatively indeterminate; no automatic second copy, write or automation. Native automation
completion may be asynchronous and external delivery is not exactly once. Activity and the confirmed receipt commit
together; an interruption before that boundary may leave a core write without a confirmed activity record. Restore
from backup may remove later receipts; reconcile those operations from authoritative data rather than retrying.
See [API notes](API.md#downstream-bulk-row-receipts) for migration and rollback constraints.

#### Consumer journal and cooperative recovery

Persist the stable business intent, exact native target, payload, guard, operation identity and a dispatch marker
before sending. Atomically retain ordered results and historical IDs/revisions. A retry of an active unused ID can
reserve it: a mutation call is NOT a read-only status check. Reuse an exact retained/eligible identity, never
replace an uncertain create. A fresh issuance is safe only for a journal-proven never-dispatched intent
(across all attempts), or a separately reconciled new intent. If no authoritative proof exists, quarantine the intent.
Use a cooperative single writer and require stop/drain of its predecessor before takeover; a client lock or
native revision does not fence a delayed remote request. No global exclusion, cross-database atomicity or
exactly-once external delivery. See [receipt lifecycle and recovery](downstream/RECEIPT-LIFECYCLE.md).

#### Worked example: preserve operation identity when a batch reply is lost

Assume a synthetic database whose native ID is `<database-id>` with a number column named Score.
Replace the placeholder with the actual ID obtained from database discovery. After positive discovery, issue two create identities with `issue_bulk_operation_ids` and retain the actual
returned strings in a durable journal. The identity placeholders below are not valid wire values.

Call `add_database_rows` with:

```json
{
  "databaseId": "<database-id>",
  "items": [
    {"operationId": "<issued-create-id-1>", "values": {"Score": 10}},
    {"operationId": "<issued-create-id-2>", "values": {"Score": 20}}
  ]
}
```

If the reply is lost, resubmit the same arguments, not new operation identities. A confirmed item
returns `replayed` with its original row ID; a pending item may return `indeterminate`.
If the first item is indeterminate, the second may be `not_attempted` in that retry.
Retain confirmed row IDs and their historical revisions in the local operation ledger; do not
assume the historical revisions still describe current state. Reconcile indeterminate items
against authorized native reads and the operator's evidence before considering any replacement
mutation. A fresh key is not a recovery mechanism for an uncertain creation.

For an intended update, query the database with `includeRowRevision: true`, find the exact
row ID in the results (paginate when necessary), and copy its current revision. Issue a new update identity
bound to that row. For example, call `update_database_rows` with:

```json
{
  "databaseId": "<database-id>",
  "items": [
    {
      "operationId": "<issued-update-id>",
      "rowId": "<confirmed-row-id>",
      "expectedRevision": "<current-query-revision>",
      "values": {"Score": 15}
    }
  ]
}
```

If a stale revision produces a conflict, read the current row again and compare the actual
values with the intended change. Do not silently substitute the new revision into the already
reserved operation key. Only after resolving the conflict should a newly intended patch receive
a fresh server-issued update identity and the newly read revision. If another confirmed item needs no further
change, omit it from that patch. Verify the resulting data with a bounded query rather than
mandatory per-item readback. This example does not bypass token scope, request limits, or the
need for separate authorization to write the database.

### Downstream lossless file property readback

Both `read_page` (database rows) and `query_database` accept optional
`includeFileProperties: true`. The usual `values` projection remains name-based;
a new `fileProperties` object is keyed by native property ID, with each file
property's name and ordered native membership. For example:

```json
{
  "fileProperties": {
    "<file-property-id>": {
      "name": "Documents",
      "files": [
        {"id": "<first-attachment-id>", "name": "same.txt"},
        {"id": "<second-attachment-id>", "name": "same.txt"}
      ]
    },
    "<empty-property-id>": {"name": "Other", "files": []}
  }
}
```

Names are the stored cell display names, not an identity lookup. Unassociated uploads
are absent; IDs are checked against native attachment ownership by that row. Empty
cells are explicit arrays. A stale, malformed or foreign reference makes that whole
cell `files: null`; no partial list or unverified filename is returned for that cell
in opt-in mode. Never treat null as empty or use it to replace a property. Omission
or false preserves the historical filename-only projection (empty values omitted).
Only actual file properties are included, not rollups, covers or page content.
The native limits of 50 entries per file cell, UUID attachment IDs and 255-character
display names apply to complete arrays; there is no truncation. This verifies
metadata ownership, not the availability or integrity of attachment bytes.

To append a file, read the cell, retain its ordered IDs and names, upload separately,
and pass the complete intended array using the native property ID in
`update_database_row` or `update_database_rows`. After an uncertain response,
read the cell again and compare actual membership; do not infer identity from names.
When using guarded bulk updates, request `includeRowRevision: true` together with
`includeFileProperties: true` and use the fresh revision and a distinct operation UUID.
The existing receipt/retry contract remains unchanged.

`read_page` reads row values through the exact native row route instead of scanning
a parent database listing (formerly limited to 1000 rows). It works for a row
individually shared within the token's allowed spaces even without database access.
It now also accepts optional `includeRowRevision: true` for such exact guarded
reconciliation. Plain pages and row templates keep their page-only projection.
Query pagination and the existing 200-row MCP limit are unchanged. No new tool,
permission boundary, migration, file transfer or general projection framework.

#### Worked example: reconcile an append without losing existing files

For an authorized synthetic row, suppose the Documents cell contains two distinct
attachments whose stored names are both `same.txt`. A third file has already been
uploaded to that same row and its returned attachment ID has been retained. Upload
alone does not associate it with the cell.

First call `read_page` with:

```json
{
  "pageId": "<row-id>",
  "includeFileProperties": true,
  "includeRowRevision": true
}
```

Use the native database ID and current row revision returned by the read. Resolve the
cell using its native property ID, not its name or the filenames in `values`.
For this example, the exact ordered membership contains the first two UUIDs below.
If the cell is missing or its `files` value is null, stop and investigate rather
than constructing a replacement. An explicit empty array is valid empty membership.

After fresh discovery, issue an update identity for the exact row. To append the third attachment,
call `update_database_rows` with the full intended
cell value and the default revision guard:

```json
{
  "databaseId": "<database-id>",
  "items": [
    {
      "operationId": "<issued-update-id>",
      "rowId": "<row-id>",
      "expectedRevision": "<current-row-revision>",
      "values": {
        "<file-property-id>": [
          {"id": "59d07b68-2725-4db4-b482-e708632ec511", "name": "same.txt"},
          {"id": "59d07b68-2725-4db4-b482-e708632ec512", "name": "same.txt"},
          {"id": "59d07b68-2725-4db4-b482-e708632ec513", "name": "third.txt"}
        ]
      }
    }
  ]
}
```

The UUIDs are illustrative: use the actual native attachment IDs and an actual server-issued update identity for the exact row. Keep the exact request for receipt
replay. After an uncertain reply, reconcile using the same operation key and a
fresh exact read; compare the ordered IDs and stored names against the intended
membership. Do not upload again or append a duplicate merely because a response
was lost. A replayed receipt proves a historical completion, not current
membership. If the guard conflicts, inspect the new membership before deciding
whether any further change is needed; preserve concurrent changes and use a
fresh server-issued update identity and fresh revision only for a newly intended patch.

For several authorized rows, the same readback flags on `query_database` support
bounded verification; follow pagination and match row and property IDs. Do not
infer a complete result from a truncated listing. This example does not grant
write permission or verify attachment bytes.

### Downstream attachment transfer

`upload_attachment` accepts a page/row ID, filename, MIME type (PNG, JPEG, GIF, WebP, PDF or plain text) and canonical base64 bytes, up to 1 MiB and the server's configured limit. It returns the native attachment ID, filename, size and SHA-256. To associate it with a row's file property, use `update_database_row` with a value such as `[{ "id": "<attachment-id>", "name": "image.png" }]`. This replaces that cell's value; preserve any existing files. Upload and association are separate operations; do not blindly retry after partial failure.

`download_attachment` takes an attachment ID, optional byte offset and length (at most 256 KiB). It returns base64 data, chunk SHA-256, total length and nextOffset (null when complete). Empty files and storage redirects are not supported by this MCP transfer; use the authorized REST API for those or larger uploads. No arbitrary URL or host path is accepted. The file type check is a basic signature check, not malware detection. Clients need actual byte access and base64 support; SDK compatibility does not imply that every chat client can access uploaded files.

### Downstream views and charts

Use `list_database_views` to read saved configuration. `create_database_view` creates a named table, board, list, gallery, calendar or timeline; configure it separately with `update_database_view` using its ID and a partial `config` (filters, sorts, grouping, columns, calculations, layout). Supplied arrays replace the previous array; omitted settings are preserved. Use stable property IDs from `get_database_schema`. Creation and update are separate native writes. View deletion is not exposed.

`append_database_chart` adds a dynamic native chart to a page without replacing its existing content: `pageId`, `databaseId`, optional `viewId`, `kind` (bar, column, line, donut), optional `groupBy` property ID, and `measure` (count or an eligible numeric property ID, including calculated properties). `list_database_charts` reads accessible top-level chart configurations. Use the widget tools below for stable chart identity, placement and editing. The legacy chart tools retain their existing inputs and outputs.

Charts consume native resolved values from ordinary saved-view rows. Measures sum stored number/currency/percent, numeric formula results, or scalar rollups configured for numeric, count, percent or days results. Formula type is determined per row at runtime, not by guessing from a sample; a configured formula with an incompatible result is unavailable. Computed grouping accepts scalar numeric rollups and numeric/text/boolean formula results, with typed exact keys (zero, text "0" and false are distinct); computed lists and dates are not groupable. Count counts rows, not distinct titles or related targets. Existing native multi-membership grouping and the 12-group cap remain. Missing stored numeric cells are excluded from sums; computed absence/error or an incompatible/nonfinite result makes the chart unavailable instead of using a partial aggregate or zero. Valid computed zero remains zero. Signed bar/column/line charts use a zero baseline. Donut requires nonnegative grouped totals and a finite positive total, checked before folding Others. Configuration discovery does not certify runtime data or rendering.

### Exact relation membership

Use `contains_id` or `not_contains_id` on relation columns in `query_database`; the value is a native target row UUID, never a title or a display ID. For example, with synthetic identifiers:

```json
{"databaseId":"<source-id>","filters":[{"column":"Links","operator":"contains_id","value":"<target-row-uuid>"}]}
```

For persisted view rules use `propertyId` and the same operator/value in the existing view settings. The referenced row must be live, belong to the configured target database and be readable under the current token. Unavailable references fail closed, even in negative or OR filters; saved configuration reads project unavailable values as null. Explicitly repair or remove such rules. The text operators are unchanged. No new tool or additional scope is needed.

### Downstream linked database views

Use `list_linked_database_views(pageId)` to read `revision`, `topLevelBlockCount`, and `blocks` containing the source `databaseId`, page-local `linkId`, optional global `blockId`, ordered `path`, saved `views`, `initialized` and `canEditViews`. Paths use zero-based child indices. Discovery follows physical nested blocks only, omits inaccessible or ambiguous sources and does not create missing views.

Use `create_linked_database_view` with `pageId`, `databaseId`, a new unique `linkId` (letters, digits, hyphens or underscores), optional `name`, `type`, `config` and `placement`. The six native types are table, board, list, gallery, calendar and timeline. Omit placement to append. For an explicit top-level index, supply `placement: { index: 1, expectedRevision: "..." }` using a fresh discovery revision. Alternatively use `beforeBlockId` or `afterBlockId` for a known unique top-level native block ID. Do not mix placement modes. For nested insertion, use the native dashboard layout contract below.

The initial tab inherits the source's first-view defaults, with explicit name/type/settings overriding those defaults. The operation returns the actual block and saved local views. Use `add_linked_database_view` with the same host/source/link IDs, a unique `requestId`, name, type and optional config to add a tab. Use `update_linked_database_view` with those three IDs and the local `viewId`, plus name/type/partial config. All property references are stable source property IDs; use `get_database_schema`. Supplied arrays replace old arrays; omitted settings and unknown native settings remain intact. Explicit null clears grouping/date selection and lets the native UI choose its default.

For retry, reuse the same creation key and settings. Existing matching state is returned without creating another block/tab or overwriting settings; after intervening changes, list and reconcile instead of blindly retrying. Creation spans the view store and collaborative document. If an initial view exists without its block, normal retry refuses to recreate it silently. Only after listing and reconciling, use the same creation key/settings with `recoverPending: true` and a fresh guarded placement including `expectedRevision`. Conflicting or orphan-marked state is refused. This is not a general transactional or indefinite idempotency guarantee. The block's source, original database views, rows and unrelated page content remain untouched. Host editor permission is required for insertion; local tab editing follows native linked-view roles (host editor with source read, or source editor with host read), with host lock enforced. Read-only tokens get discovery only. No deletion, arbitrary block writes or cross-page relocation.

### Downstream database-backed dashboard widgets

`list_dashboard_widgets(pageId)` returns a page `revision`, `topLevelBlockCount`, `canEdit`, and physical nested widget `blocks` with `blockId` (null for legacy content), zero-based `path`, native `kind`, `valid` and typed `config`. Inaccessible or ambiguous widgets are omitted as a whole; authorized widgets with invalid stored configuration have `valid: false` and null config. No rows, arbitrary attributes, feed credentials or synced-block traversal. Unconfigured and non-database modes are not exposed.

`create_dashboard_widget` takes `pageId`, a new client-generated UUID `blockId`, the fresh `expectedRevision` from listing, a typed `config`, and optional #17 `placement` (append by default, top-level index, or a unique before/after block ID). A matching retry with the same ID and configuration returns the same block; conflicting reuse or a stale revision for a missing block fails. Placement cannot relocate an existing block. List and reconcile after ambiguous responses; no indefinite idempotency guarantee.

`update_dashboard_widget` takes `pageId`, `blockId`, fresh `expectedRevision` and a partial `config` with the same `kind`. Only supplied fields change; arrays replace membership and retain unknown attributes on retained source entries. To explicitly adopt an unaddressed legacy widget, supply its listed `legacyPath` and a fresh UUID as `blockId`. Adoption and the patch are one targeted Yjs change. No read-side identity assignment. Do not retry stale updates or reuse an adoption path without listing again.

| config.kind | Supported fields (create defaults when omitted) |
| --- | --- |
| databaseRows | databaseId, viewId (null), limit (5; choices 3/5/10/20) |
| progressBar | databaseId, viewId (null), checkbox (null = first checkbox in legacy mode), optional calculation (propertyId, unit), label (empty); database mode only |
| chart | databaseId, viewId (null), chartType (bar, column, line, donut; bar), groupBy (null = native default), measure (count or eligible numeric/calculated property ID; count) |
| calendarBlock | sources (1–20 unique databases), mode (month or week; month) |
| upcomingEvents | sources (same as calendar), days (14; choices 7/14/30/90) |
| quoteOfDay | databaseId, viewId (null), authorProp (null or text/select/status property ID); database mode only |

A calendar source is `{ databaseId, propertyId, color }`, with propertyId null for the native default date property and a native option color (gray, brown, orange, yellow, green, blue, purple, pink, red). Calendar date properties can be date, created time or last edited time. Explicit property/view IDs must exist and match the native type. Use ordinary database views, not local linked views. Null viewId selects the first ordinary view; an invalid explicit view is rejected, not substituted. Calendar and upcoming widgets use their native database/date source semantics, not saved-view filters.

Example creation configuration: `{ "kind": "progressBar", "databaseId": "<source-id>", "viewId": "<ordinary-view-id>", "checkbox": "<checkbox-id>", "label": "Completed" }`. Use property IDs from `get_database_schema` and views from `list_database_views`. The update configuration can be as small as `{ "kind": "progressBar", "label": "New label" }`.

Calculated progress is optional: `{ "kind": "progressBar", "databaseId": "<source-id>", "viewId": "<ordinary-view-id>", "calculation": { "propertyId": "<numeric-or-calculated-property-id>", "unit": "ratio" } }`. Exactly one row must match the view. `ratio` means 0–1, `percent` means 0–100; choose explicitly (native percent rollup values are 0–100). The native formula owns any numerator/denominator. Missing, invalid, unavailable, nonfinite or out-of-range results, including divide-by-zero errors, zero or multiple rows, are unavailable, not 0%. A legitimate zero displays 0%. No average, implicit sum or clamping. To switch an existing explicit checkbox widget, patch `checkbox: null` and `calculation` together; to restore checkbox mode, patch `calculation: null` and the desired checkbox in the same revision-guarded update. Legacy readback omits the optional field when not set. Non-database modes are unchanged and are not exposed by these tools. Calculated visuals use the native dependency-aware refresh, without presenting offline, locally patched or known failed computed snapshots as values. An observed browser or transport disconnect invalidates calculated eligibility until that database obtains a new native response (including a genuine conditional confirmation) in the current connectivity generation. Restored connectivity, unrelated requests and responses spanning an observed disconnect do not validate a snapshot. If a configured computed view filter has an unavailable dependency, a calculated visualization is unavailable rather than silently dropping the failed row. No additional read or mutation permission is granted.

Host viewer and reader access to **all** sources are required for discovery. Writes require an unlocked host with editor rights, and reader access to all old and new sources within the token scope. Read-only agents receive listing only. No change to source databases, rows, view configuration, calendar feeds, widget actions or kind conversion. For nested insertion, use the layout contract below. Existing native browser computation remains authoritative.

### Downstream native dashboard layout

`list_dashboard_layout(pageId)` returns a canonical page revision, topLevelBlockCount, canEdit and ordered physical block descriptors. Each descriptor has kind, blockId (null if absent or ambiguous), path and parentPath (zero-based child indices), and targetable; column descriptors also have width (null = native equal/default) and childCount. Only root and physical native columns/column chains are traversed. Inaccessible source-backed blocks are omitted, unsupported blocks are not exposed as generic writable content, and paths may contain gaps. No text, row data, source configuration, arbitrary attributes or synced-reference traversal. Discovery never assigns IDs or initializes views.

`create_dashboard_column_group` takes pageId, a new UUID blockId, two or three distinct new UUID columnIds, expectedRevision, optional widths and optional root placement. All identities must be distinct and unused in the physical host. Omit widths for native equal/default; explicit positive fractions must match the column count and sum to 1 at four-decimal precision. Each column starts with an empty native paragraph. Returns the actual group and column IDs, paths, width shares and revision. An identical matching retry is a no-op; changed, colliding or ambiguously placed groups require reconciliation. No resize, deletion, nested group creation or ID assignment to legacy columns.

Both `create_linked_database_view` and `create_dashboard_widget` accept placement.parentColumnId. Supply a stable column ID from discovery, a fresh expectedRevision, and exactly one index (zero-based position among direct children), beforeBlockId or afterBlockId (unique authorized direct child). For widgets the outer expectedRevision and placement revision must agree. Legacy columns without IDs are discovery-only. Root placement behavior is unchanged; matching nested retry must still match its parent and position. Use discovery before each mutation and after ambiguous responses; no indefinite idempotency guarantee.

Example: `{ "parentColumnId": "<column-id>", "index": 1, "expectedRevision": "<revision>" }`. Existing empty paragraphs are preserved. Native host and all source permissions, token space restrictions, locks, linked local-view ownership and widget validation remain authoritative. No relocation (including within a page): a logical block ID alone does not establish Yjs identity or safety for delayed editor updates. No arbitrary layout JSON, synced-block writes, cross-page placement or whole-page replacement.

#### Worked example: assemble a native dashboard

Build a two-column project dashboard on an existing ordinary page: a linked Tasks table on the
left (60%) and a completion progress bar on the right (40%). This is a sequence of MCP tool calls,
not a whole-page rewrite or a single atomic transaction. Use a write-enabled token with host editor
access and read access to the Tasks source; respect the host lock and the token's space scope.
The existing editorial content and source database stay in place.

The JSON below contains illustrative IDs and revision placeholders: substitute values from your
own discovery results, generate three fresh distinct UUIDs for the group and columns and one for the
widget, and keep the creation IDs for reconciliation. Never use a displayed name or a path as a
substitute for a stable ID.

1. **Discover the host and source.** Use `list_spaces` and `list_pages` (with the selected
   `spaceId`) to find the dashboard page, and `list_databases` to identify Tasks. Call
   `get_database_schema` with `{"databaseId":"<tasks-id>"}` and select the ID of its
   checkbox property (for example Done). Call `list_database_views` with the same database ID and
   select an existing ordinary saved view whose filters should apply to the progress widget.
   Read `list_dashboard_layout` with `{"pageId":"<dashboard-id>"}`; stop if `canEdit`
   is false. Use the returned `revision` as the first expected revision.

2. **Create the root column group.** In this example, discovery returned
   `topLevelBlockCount: 2`, so insertion at index 2 appends without replacing existing blocks.
   Use your actual root count and revision.

   `create_dashboard_column_group`

   ```json
   {
     "pageId": "<dashboard-id>",
     "blockId": "<new-group-uuid>",
     "columnIds": ["<new-left-uuid>", "<new-right-uuid>"],
     "widths": [0.6, 0.4],
     "expectedRevision": "<rev-before-group>",
     "placement": {"index": 2, "expectedRevision": "<rev-before-group>"}
   }
   ```

   Read the actual returned `blockId`, `columns[].blockId`, paths and revision. Call
   `list_dashboard_layout` again; confirm the two columns are targetable, have the intended
   parent and widths, and each has the expected `childCount: 1` for the newly inserted paragraph. The
   discovered column IDs are the placement targets. Do not write to ID-less legacy columns.

3. **Insert the linked table in the left column.** Read `list_linked_database_views` for the
   host and require its `revision` to equal the fresh layout discovery's revision. If they differ,
   repeat discovery and reassess placement. Index 1 is
   after the initial empty paragraph in the selected column, not an index in the root.
   If the physical children have changed, choose the intended direct-child position again.

   `create_linked_database_view`

   ```json
   {
     "pageId": "<dashboard-id>",
     "databaseId": "<tasks-id>",
     "linkId": "tasks-dashboard-table",
     "name": "Tasks",
     "type": "table",
     "placement": {
       "parentColumnId": "<discovered-left-uuid>",
       "index": 1,
       "expectedRevision": "<rev-before-table>"
     }
   }
   ```

   Choose a unique page-local `linkId` for this new block; the example string is not a
   globally reserved ID. The initial local view inherits the source's first-view defaults
   except for explicit overrides. Keep the returned linked identity and local view ID;
   neither a local view ID nor a `linkId` substitutes for a native block anchor.

4. **Insert a progress widget on the right.** Discover the layout again, confirm the
   right column's direct-child position, then call `list_dashboard_widgets`. Require the layout
   and widget listings to describe the same revision; otherwise repeat discovery and reassess
   placement. The outer revision and the nested placement revision must agree. The widget uses the
   **ordinary source view** selected in step 1, not the linked table's local view ID.

   `create_dashboard_widget`

   ```json
   {
     "pageId": "<dashboard-id>",
     "blockId": "<new-widget-uuid>",
     "expectedRevision": "<rev-before-widget>",
     "config": {
       "kind": "progressBar",
       "databaseId": "<tasks-id>",
       "viewId": "<ordinary-source-view-id>",
       "checkbox": "<done-checkbox-id>",
       "label": "Completed"
     },
     "placement": {
       "parentColumnId": "<discovered-right-uuid>",
       "index": 1,
       "expectedRevision": "<rev-before-widget>"
     }
   }
   ```

5. **Verify and reconcile.** List the layout, linked database views and widgets again. Verify
   the actual group and column identities and paths, widths, linked source/local view and
   widget identity/configuration. The intended table and progress bar are in different columns;
   the initial paragraphs and unrelated page content remain. Use the native editor to verify
   desktop widths, mobile stacking and the calculated progress. The two components can have
   different filters because the linked table's local view is independent of the ordinary
   source view used by the progress widget.

If a call conflicts or its response is lost, stop the sequence and discover the current state
before issuing another write. Compare identity, configuration, parent and intended direct-child
position. If the intended block already exists and matches, continue from that state without
creating a duplicate; an identical retry is bounded to matching state. If it is absent and
the identity is unused, reconcile the intended position and retry the same creation with a fresh
revision, not a new identity merely to bypass a conflict. For a matching interrupted linked-view
creation whose initial view exists without the block, use `recoverPending: true` only after
reconciling that pending state, with the original creation settings and fresh guarded placement.
If identities, saved settings or placement conflict, the source is inaccessible, or the host is
locked, stop and resolve the conflict rather than moving, replacing or recreating content.
An absent discovery entry does not prove that the ID is unused: inaccessible or ambiguous blocks
can be omitted. This workflow does not provide relocation or rollback of earlier successful calls.

## Keeping an eye on agents

- Every version of a page written by an agent is kept in the page's **history**, marked *via Claude* (the token's
  name).
- **My account › API tokens** lists what apps and agents changed, latest first (the last 1000 changes): which page
  they created, completed, rewrote, which rows they added or changed.

## For developers

The server speaks MCP's Streamable HTTP transport, without sessions: `POST /mcp` with a JSON-RPC message and an
`Authorization: Bearer` header. Without a valid token it answers `401` with a `WWW-Authenticate` header pointing to
`/.well-known/oauth-protected-resource/mcp`, from which clients discover the OAuth server
(`/.well-known/oauth-authorization-server`): registration at `/api/oauth/register`, consent page at
`/oauth/authorize`, tokens at `/api/oauth/token` (`authorization_code` with S256 PKCE, `refresh_token`), revocation at
`/api/oauth/revoke`. Redirect addresses must be `https://…` or on `localhost`.

The tools call the [REST API](API.md) as the token's user, so they follow the same permissions and the same rate
limit (300 requests a minute, `API_RATE_LIMIT`).
