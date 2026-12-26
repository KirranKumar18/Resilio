import { readFile, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

const endpoint = process.env.RESILIO_MONITOR_URL || 'https://eynztcfot72xze4gumx5c6azj40iufyi.lambda-url.ap-south-1.on.aws';
const token = (await readFile('.deploy/dashboard-access.txt', 'utf8')).trim();
const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function recovery(action) {
  const response = await fetch(`${endpoint}/api/database-recovery`, {
    method: action ? 'POST' : 'GET', headers, body: action ? JSON.stringify({ action }) : undefined,
    signal: AbortSignal.timeout(25000),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || `Recovery API returned HTTP ${response.status}`);
  return result;
}

let state = await recovery();
assert.ok(state.database, 'Database status must be available.');
if (!state.database.multiAz) console.log('Native Multi-AZ failover is unavailable on the current Single-AZ deployment.');
const active = state.job && !['complete', 'failed'].includes(state.job.phase);
if (active) assert.equal(state.job.kind, 'pitr', 'A different recovery exercise is active.');
else {
  assert.equal(state.session, 'running', 'Start a running lab session before the recovery drill.');
  state = await recovery('db-pitr');
}
const id = state.job.id;
const evidence = { started: new Date().toISOString(), id, transitions: [] };
let previousPhase;
const deadline = Date.now() + 75 * 60 * 1000;
while (Date.now() < deadline) {
  try {
    state = await recovery();
    assert.equal(state.job.id, id, 'The recovery exercise changed unexpectedly.');
  } catch (error) {
    console.log(`Temporary status check failure: ${error.message}`);
    await delay(15000);
    continue;
  }
  const { job } = state;
  if (job.phase !== previousPhase) {
    evidence.transitions.push({ phase: job.phase, observedAt: new Date().toISOString() });
    console.log(job.phase, job.error || '');
    previousPhase = job.phase;
  }
  evidence.latest = job;
  await writeFile('.deploy/database-recovery-live-validation.json', JSON.stringify(evidence, null, 2));
  if (['complete', 'failed'].includes(job.phase)) {
    assert.equal(job.phase, 'complete', job.error || 'Recovery did not complete.');
    assert.equal(job.markerRemoved, true);
    assert.equal(job.recoveredMarker, true);
    assert.equal(job.cleanupComplete, true);
    assert.notEqual(job.recoveredZone, job.originalZone);
    console.log('Verified: a real point-in-time restore recovered the deleted synthetic marker in another zone, and the test database was removed.');
    process.exit(0);
  }
  await delay(15000);
}
throw new Error('Exercise is still pending. The AWS watchdog continues the recovery and cleanup workflow.');
