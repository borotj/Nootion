# Receipt lifecycle v2: transition and recovery

Scope: #64, [approved v0.2 design](https://github.com/borotj/Nootion/issues/64#issuecomment-7326553866).
The application contract is separate from integrator operations. No actual deployment, restore, maintenance or
consumer cutover is implied. Existing #24 deployments retain V1 until separately qualified transition.

## Admission and retention

One server process and one external exclusive launch location per data directory. V2 identities are opaque
server-issued values; a process-local signing secret and generation are replaced at every boot and at most
every 24 running hours. The old signer is never persisted. Retained exact receipts win over expiry under
current permissions. Unknown or compacted legacy IDs and absent old V2 IDs can never reserve. No semantic
deduplication of new identities, no global writer lease, no external exactly-once promise.

`BULK_RECEIPT_RETENTION_DAYS` defaults to 90 (integer 1–3650). Days mean credited running time, not a calendar
SLA. Durable watermark is boot anchor plus monotonic elapsed milliseconds; checkpoint and terminal resolution
are transactional; a crash may lose uncommitted credit, never double it. Policy changes apply prospectively;
legacy terminal deadlines start conservatively at V2 initialization. Old deadlines are never automatically
shortened. Reserved/core remain indefinite until explicit closure; closure is historical uncertainty, not success.
Both caps remain 10,000 per principal/database and 100,000 per instance.

The native admin preview is aggregate only. `BULK_RECEIPT_MAINTENANCE=true` **and** external launch record
maintenanceAllowed:true are required for explicit manual maintenance; default disabled. Each confirmed call
deletes at most 250 eligible resolved records and atomically records minimal native audit evidence. Repeat
only while eligible; no automatic loop or VACUUM. Scope counts do not reveal global occupation to a token.
Persistent unresolved saturation is a capacity refusal, not permission to invent a new key.

## Supported launch contract (breaking deployment prerequisite)

Before running the new server, the integrator must provision an external local filesystem record, outside the
data directory and all restored archive sets, and configure its absolute path through
`NOOTION_RECEIPT_LAUNCH_STATE`. Use a single canonical location for every launch path of that data directory.
Example record for an explicitly qualified normal launch (synthetic reference):

```json
{"contractVersion":2,"mode":"normal","evidenceRef":"example-qualified-transition","maintenanceAllowed":false}
```

Record changes are integrator-owned and must be atomic, durable, stopped/drained, and separately authorized.
Keep the record and sibling lock directory on the same supported local filesystem, shared across every
possible process/container launch for that data directory. The server atomically creates the sibling
`.lock` directory before opening SQLite or building the app. Missing/invalid record, held mode, conflicting
lock or unsupported paths refuse startup. Never remove an existing lock based on its age; after a crash,
an integrator must prove every prior process is stopped and reconcile before clearing it. Old binaries do
not honor this contract and must be independently excluded from launch and access. A different lock path,
live DB swap, unsupported filesystem or arbitrary operator bypass is outside the guarantee. No external
service, cluster or new infrastructure requirement. Enrollment and actual placement are integration gates.

During normal startup the DB migration/clock/authority is validated before application initialization. Failure
stops the process and may retain the lock; no automatic retry/release. Graceful shutdown closes fresh
admission, drains the app, closes DB and releases the lock. Remote effects can remain uncertain even after
the local process has stopped. All deployment modes that invoke the server entrypoint need explicit
enrollment (including local/desktop use, see [native launcher](../DESKTOP.md#how-it-works)). Test helpers that instantiate isolated apps are not a production
launch mechanism.

## Supported restore (offline)

1. Inventory clients, queued/unknown intents, journal coverage and actual headroom before incompatible
   transition; stop/drain all native writers, UI/collab, jobs and effects; verify no old process or launch path.
2. Retain consistent DB/WAL and attachment/object versions, pre-restore watermark/policy/extension evidence
   and consumer journal. Atomically set external record to mode:hold and maintenanceAllowed:false before
   replacing files. No normal startup while held; no DB open/migration, listener, plugin or background worker.
3. On an isolated restored copy and only under external hold, explicitly invoke the supported server binary
   with `--receipt-recovery-check` for bounded read-only SQLite integrity/phase/clock summary, or
   `--receipt-recovery-prepare` for approved additive migrations and conservative deadline extension.
   Both acquire the same lock, never construct the app, and accept no arbitrary SQL. Example
   `node dist/index.js --receipt-recovery-check` with the normal config plus the held external record.
   The optional external `retentionFloorMs` is an independently evidenced longer remaining duration; prepare
   honors it and current retention, never shortens a deadline. For pre-V2 data, prepare durably records the
   terminal deadline floor while leaving resolution provenance pending. First normal boot takes the maximum of
   that stored floor, its configured interval and any launch-record floor, then initializes terminal provenance.
   Retain the external recovery evidence through release. Subsequent policy changes remain prospective. Do not enable maintenance
   if policy/extension continuity is uncertain. Verify attachments and external effects separately.
4. Reconcile or quarantine post-snapshot operations using authorized native/external evidence and the consumer
   journal. A retained receipt is historical only; absent is not proof of no effect. Never recreate blindly.
   Under hold no native mutation, replay by mutation, maintenance, closure or ordinary API/UI is available.
5. The authorized independent integrator records binary/source, snapshot/schema, verified stopped-process
   boundary, DB/attachment integrity, old-ID refusal, clock/policy handling and journal decisions. Only after
   the owner-approved recovery decision atomically replace hold with normal while stopped and exclusively
   locked. Uncertain evidence or failed release stays offline. A successful new boot uses a fresh signer.
   If a normal launch fails, reconcile and re-establish hold before another recovery attempt.

A DB-only epoch cannot detect a stale restore. This procedure deliberately does not promise detection of
arbitrary undeclared rollback, nor protection from old binaries, alternate launch paths or restored external
side effects. No downgrade to a V1 admission-capable binary without independently blocking all bulk mutation
interfaces (including native REST opt-in) and reconciling outstanding keys. Prefer forward repair.

## Qualification

Permanent tests own compact behavior; native capacity/recovery benchmark is opt-in:
`pnpm build` then `pnpm --filter @nootion/server qualify:receipts`. The separate receipt-qualification PR label
invokes the same command on the exact head, outside required/default CI. Remove and reapply only when a
changed candidate needs qualification. Fixtures are disposable and must never target a shared instance. The integrator must
still qualify actual client inventory, pending-intent disposition, journal readiness, headroom and stop/drain
before any real incompatible activation. No maintenance on shared data during engineering qualification.
