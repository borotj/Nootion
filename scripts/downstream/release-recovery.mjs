// Candidate announcement state machine. API writes are never blindly retried.
const positiveId = n => Number.isSafeInteger(n) && n > 0;
const fail = message => { throw new Error(message); };
function validate(release, tag, revision, id) {
  if (!release || !positiveId(release.id) || (id !== undefined && release.id !== id) ||
      release.tag_name !== tag || release.target_commitish !== revision ||
      release.prerelease !== true || typeof release.draft !== "boolean" ||
      !Array.isArray(release.assets) || release.assets.length > 1 ||
      (!release.draft && release.assets.length !== 1)) fail("Inconsistent candidate release");
  for (const asset of release.assets) {
    if (!positiveId(asset.id) || asset.name !== "candidate.json" ||
        asset.state !== "uploaded" || !positiveId(asset.size)) fail("Incomplete or foreign candidate asset");
  }
  return release;
}
export async function announceById({ api, tag, revision, content, allowCreate = true, delays = [1000, 2000, 4000, 8000],
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
  if (!/^[0-9a-f]{40}$/.test(revision) || tag !== "candidate-" + revision ||
      !Buffer.isBuffer(content) || !content.length) fail("Invalid announcement input");
  // Only transient read errors or missing state may be retried. Contract errors fail immediately.
  async function readUntil(read, accept) {
    for (let i = 0; i <= delays.length; i++) {
      let value;
      try { value = await read(); } catch (e) {
        if (e?.permanent) throw e;
      }
      const result = accept(value);
      if (result !== null) return result;
      if (i < delays.length) await sleep(delays[i]);
    }
    fail("Candidate state could not be reconciled within retry bound");
  }
  const match = list => {
    if (!Array.isArray(list)) fail("Invalid release list");
    const matches = list.filter(r => r.tag_name === tag);
    if (matches.length > 1) fail("Duplicate candidate releases");
    return matches.length ? validate(matches[0], tag, revision) : null;
  };
  const discover = () => readUntil(() => api.list(), list => list === undefined ? null : { release: match(list) });
  const byId = (id, ready = () => true) => readUntil(() => api.get(id), value => {
    if (value == null) return null;
    const r = validate(value, tag, revision, id);
    return ready(r) ? r : null;
  });
  async function checkAsset(release) {
    if (release.assets.length !== 1 || release.assets[0].size !== content.length) fail("Candidate asset size mismatch");
    const asset = release.assets[0];
    const actual = await readUntil(() => api.download(asset.id), v => v == null ? null : v);
    if (!Buffer.isBuffer(actual) || !actual.equals(content)) fail("Existing candidate metadata differs; never overwrite");
  }
  await api.verifyTag(false);
  let { release } = await discover();
  if (!release && !allowCreate) {
    // A previous attempt may have completed a POST whose response was lost.
    release = await readUntil(() => api.list(), v => v === undefined ? null : match(v))
      .catch(() => fail("Candidate creation not authorized after previous attempt"));
  }
  if (!release) {
    await api.guard();
    let created;
    try { created = await api.create(); } catch (e) {
      // A rejected or lost response might still have created a draft. Do not POST again.
      release = await readUntil(() => api.list(), v => v === undefined ? null : match(v));
    }
    if (created !== undefined) {
      release = validate(created, tag, revision);
      if (!release.draft || release.assets.length) fail("Unexpected create response");
    }
    if (!release) fail("Missing authoritative candidate release identity");
  }
  const id = release.id;
  release = await byId(id);
  if (!release.assets.length) {
    if (!release.draft) fail("Public release missing asset");
    await api.guard();
    try { await api.upload(id, content); } catch { /* Reconcile by ID; never repeat upload. */ }
    release = await byId(id, r => r.assets.length === 1);
  }
  await checkAsset(release);
  await api.guard();
  if (release.draft) {
    try { await api.publish(id); } catch { /* Reconcile by ID; never repeat PATCH. */ }
    release = await byId(id, r => !r.draft);
  }
  await checkAsset(release);
  await api.verifyTag(true);
  await api.guard();
  const published = await readUntil(() => api.publicByTag(), value => {
    if (value == null) return null;
    const r = validate(value, tag, revision, id);
    return r.draft ? null : r;
  });
  await checkAsset(published);
  // A stale list may omit the release, but must never identify a different or duplicate one.
  const final = (await discover()).release;
  if (final && final.id !== id) fail("Candidate release identity changed");
  return id;
}
