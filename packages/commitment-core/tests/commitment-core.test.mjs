import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto'; // Independent oracle in tests only.
import { computeSnapshotDigest, signSnapshot, verifySnapshotIntegrity } from '../schema.mjs';
import { evaluateJointCommitment as evaluate } from '../matcher.mjs';
import { verifyCommitmentResult as verify } from '../verifier.mjs';
import { createDemoScenario as demo, createFaultScenario, createScenario, FAULT_SCENARIOS } from '../fixtures.mjs';

function check(input, result, expected = true) {
  const verdict = verify({ ...input, claimedResult: structuredClone(result) });
  assert.equal(verdict.verified, expected, JSON.stringify(verdict));
  assert.equal(verdict.errors.length === 0, expected);
  assert.ok(verdict.checks.length);
}

test('canonical SHA-256 matches independent UTF-8 vectors including padding boundaries', () => {
  for (const n of [0, 1, 55, 56, 63, 64, 65, 128, 1000]) {
    const a = 'x'.repeat(n);
    const z = [{ café: '🚦', a: [2, true, null, '港'] }];
    const canonical = JSON.stringify({ a, z: [{ a: z[0].a, café: '🚦' }] });
    assert.equal(computeSnapshotDigest({ z, a }), createHash('sha256').update(canonical).digest('hex'));
    const key = { a: 'x'.repeat(Math.max(0, n - 8)) };
    assert.equal(computeSnapshotDigest(key), createHash('sha256').update(JSON.stringify(key)).digest('hex'));
  }
  const input = { ordered: ['x', 'y'] };
  const signed = signSnapshot(input);
  assert.ok(verifySnapshotIntegrity(signed));
  assert.ok(!('integrity' in input));
  signed.ordered.reverse();
  assert.equal(verifySnapshotIntegrity(signed), false);
  for (const value of [NaN, Infinity, undefined, 1n, Array(1)]) {
    assert.throws(() => computeSnapshotDigest({ value }));
  }
});

test('three independent approvals, two slots, one relaxation, then a tight two-job conflict', () => {
  const initial = demo();
  const blocked = evaluate(initial);
  assert.equal(blocked.status, 'INFEASIBLE');
  assert.equal(blocked.max_matching_size, 2);
  assert.deepEqual(Object.values(blocked.individual_green_lights), [true, true, true]);
  assert.deepEqual(blocked.hall_witness.job_ids, ['job-kernel-bench', 'job-rlhf-rollout', 'job-vision-eval']);
  assert.deepEqual(blocked.hall_witness.neighbor_slot_ids, ['aurora::tok-a1', 'boreal::tok-b1']);
  assert.equal(blocked.hall_witness.deficiency, 1);
  check(initial, blocked);
  const relaxed = demo('relaxed');
  const ok = evaluate(relaxed);
  assert.equal(ok.status, 'FEASIBLE');
  assert.equal(ok.assignment['job-kernel-bench'], 'aurora::tok-a2');
  check(relaxed, ok);
  const removed = demo('removed');
  const conflict = evaluate(removed);
  assert.deepEqual(conflict.hall_witness.job_ids, ['job-rlhf-rollout', 'job-vision-eval']);
  assert.deepEqual(conflict.hall_witness.neighbor_slot_ids, ['aurora::tok-a1']);
  check(removed, conflict);
  const fourth = demo('fourth');
  const four = evaluate(fourth);
  assert.equal(four.status, 'FEASIBLE');
  assert.equal(four.reassignment_diff.churn_count, 0);
  assert.equal(four.reassignment_diff.kept.length, 3);
  assert.equal(four.reassignment_diff.newly_assigned.length, 1);
  check(fourth, four);
});

const faults = {
  tampered_digest: 'DIGEST_MISMATCH', auth_revoked: 'AUTH_REVOKED',
  incomplete_candidates: 'INCOMPLETE_CANDIDATES', version_mismatch: 'SNAPSHOT_VERSION_MISMATCH',
  expired_snapshot: 'SNAPSHOT_EXPIRED', provider_timeout: 'PROVIDER_TIMEOUT',
  missing_field: 'MISSING_REQUIRED_FIELD', window_mismatch: 'WINDOW_MISMATCH',
  unsupported_schema: 'SCHEMA_VERSION_UNSUPPORTED', auth_denied: 'AUTH_DENIED',
};
function expectBlocked(input, code) {
  const result = evaluate(input);
  assert.equal(result.status, 'CANNOT_CONFIRM', code);
  assert.ok(result.reasons.some(r => r.code === code), JSON.stringify(result.reasons));
  for (const field of ['proof', 'graph', 'assignment', 'hall_witness']) assert.ok(!(field in result));
  check(input, result);
  return result;
}
for (const [name, code] of Object.entries(faults)) {
  test('fails closed and rejects both conclusive claims on ' + name, () => {
    const input = createFaultScenario(name);
    const refused = expectBlocked(input, code);
    expectBlocked(FAULT_SCENARIOS[name], code);
    check(input, evaluate(demo('relaxed')), false);
    check(input, evaluate(demo()), false);
    check(demo(), refused, false);
    refused.reasons = [{ code: 'MADE_UP', provider_id: null, detail: '' }];
    check(input, refused, false);
  });
}

test('rejects stale or incomplete batches, invalid identifiers, timestamps and undisclosed fields', () => {
  for (const [code, edit] of [
    ['MISSING_REQUIRED_FIELD', i => { delete i.nowIso; }],
    ['MISSING_REQUIRED_FIELD', i => { delete i.providerSnapshots[0].integrity.digest; }],
    ['SNAPSHOT_VERSION_MISMATCH', (i, s) => { s.expected_snapshot_version = 'other'; }],
    ['SNAPSHOT_VERSION_MISMATCH', (i, s) => i.providerSnapshots.push(signSnapshot({ ...s, snapshot_version: 'v9' }))],
    ['INCOMPLETE_CANDIDATES', (i, s) => s.job_eligibility.pop()],
    ['INCOMPLETE_CANDIDATES', (i, s) => { s.complete = 'true'; }],
    ['MISSING_PROVIDER', i => i.providerSnapshots.pop()],
    ['SNAPSHOT_EXPIRED', (i, s) => { i.nowIso = s.expires_at; }],
    ['INVALID_TIMESTAMP', (i, s) => { s.issued_at = '2026-02-30T00:00:00Z'; }],
    ['INVALID_TIMESTAMP', i => { i.nowIso = '2026-12-19'; }],
    ['SNAPSHOT_NOT_YET_VALID', (i, s) => { s.issued_at = s.expires_at; }],
    ['INVALID_IDENTIFIER', (i, s) => s.job_eligibility[0].candidate_slot_tokens.push('a::b')],
    ['DUPLICATE_JOB', i => i.jobs.push(i.jobs[0])],
    ['DUPLICATE_ELIGIBILITY', (i, s) => s.job_eligibility.push(s.job_eligibility[0])],
    ['GREEN_LIGHT_MISMATCH', (i, s) => { s.job_eligibility[0].individual_green_light = false; }],
    ['UNEXPECTED_FIELD', (i, s) => { s.hostname = 'private-hostname'; }],
    ['UNEXPECTED_FIELD', (i, s) => { s.job_eligibility[0].cost_usd = 1000; }],
    ['UNEXPECTED_FIELD', i => { i.jobs[0].hostname = 'private-hostname'; }],
  ]) {
    const input = demo();
    edit(input, input.providerSnapshots[0]);
    if (code !== 'MISSING_REQUIRED_FIELD') input.providerSnapshots[0] = signSnapshot(input.providerSnapshots[0]);
    const result = expectBlocked(input, code);
    assert.doesNotMatch(JSON.stringify(result), /private-hostname/);
  }
});

function graphInput(rows, previous = null) {
  const jobs = rows.map((_, j) => ({ job_id: 'j' + j }));
  const snap = signSnapshot({
    schema_version: 'commitment-snapshot/v1', provider_id: 'p', provider_name: 'Pool',
    snapshot_version: 1, window_id: 'w', issued_at: '2026-12-18T23:00:00Z',
    expires_at: '2026-12-19T01:00:00Z', auth_status: 'authorized', complete: true, timed_out: false,
    job_eligibility: jobs.map(({ job_id }, j) => ({ job_id, individual_green_light: rows[j].length > 0,
      candidate_slot_tokens: rows[j].map(s => 's' + s) })),
  });
  return { jobs, providerSnapshots: [snap], nowIso: '2026-12-19T08:00:00+08:00', previousAssignment: previous };
}

test('deduplicates within one provider, separates equal tokens across providers and is order stable', () => {
  const input = graphInput([[0, 0], [0]]);
  const one = evaluate(input);
  assert.deepEqual(one.hall_witness.neighbor_slot_ids, ['p::s0']);
  check(input, one);
  input.providerSnapshots.push(signSnapshot({ ...input.providerSnapshots[0], provider_id: 'q' }));
  const two = evaluate(input);
  assert.equal(two.status, 'FEASIBLE');
  assert.deepEqual(new Set(Object.values(two.assignment)), new Set(['p::s0', 'q::s0']));
  input.jobs.reverse();
  input.providerSnapshots.reverse();
  assert.deepEqual(evaluate(input).assignment, two.assignment);
  check(input, evaluate(input));
});

test('minimum churn beats fixing every legal old edge and handles an alternating chain', () => {
  const input = graphInput([[0, 1], [1, 2], [0, 3], [3]], { j0: 'p::s0', j1: 'p::s1', j2: 'p::s3' });
  const result = evaluate(input);
  assert.deepEqual(result.assignment, { j0: 'p::s1', j1: 'p::s2', j2: 'p::s0', j3: 'p::s3' });
  assert.equal(result.reassignment_diff.churn_count, 3);
  check(input, result);
});

test('independent verifier rejects forged results including inconsistent duplicate representations', () => {
  const yes = graphInput([[0], [1]]);
  const no = graphInput([[0], [0], []]);
  for (const [input, mutate] of [
    [yes, r => { r.assignment.j0 = 'p::s1'; }],
    [yes, r => { r.assignment.j0 = 'p::s999'; }],
    [yes, r => { delete r.assignment.j1; }],
    [yes, r => { r.assignment_list.pop(); }],
    [yes, r => { r.proof.edges[0].slot_id = 'p::s11'; }],
    [yes, r => { r.graph.adjacency.j0 = ['invented']; }],
    [no, r => { r.hall_witness.job_ids.push('alien'); }],
    [no, r => { r.hall_witness.job_ids.push(r.hall_witness.job_ids[0]); }],
    [no, r => { r.hall_witness.neighbor_slot_ids.push('ghost'); }],
    [no, r => { r.hall_witness.deficiency++; }],
    [no, r => { r.proof.job_ids = []; }],
    [no, r => { r.max_matching_size++; }],
    [no, r => { r.partial_assignment = {}; }],
  ]) {
    const r = evaluate(input);
    mutate(r);
    check(input, r, false);
  }
  for (const bad of [null, {}, { status: 'FEASIBLE' }, { status: 'INFEASIBLE', hall_witness: {} }]) {
    check(yes, bad, false);
  }
});

test('site action IDs give fresh replays, not shared mutable samples', () => {
  for (const [scenario, state] of Object.entries({
    paradox_three_green_two_gpus: 'INFEASIBLE', rescue_relax_kernel_pcie: 'FEASIBLE',
    cascade_drop_boreal_b1: 'INFEASIBLE', min_churn_four_jobs: 'FEASIBLE',
    fault_provider_timeout: 'CANNOT_CONFIRM', fault_missing_field: 'CANNOT_CONFIRM',
  })) {
    const input = createScenario(scenario);
    input.jobs.length = 0;
    const fresh = createScenario(scenario);
    assert.equal(evaluate(fresh).status, state);
  }
  assert.throws(() => createScenario('invented'));
});

test('even consistent forgeries of all displayed edges or both copies of a Hall set fail', () => {
  const yes = graphInput([[0], [1]]);
  for (const [a, b] of [['p::s1','p::s0'], ['p::s0','p::s0'], ['p::s0','p::s2']]) {
    const result = evaluate(yes);
    result.assignment = { j0: a, j1: b };
    result.assignment_list = result.proof.edges = result.reassignment_diff.newly_assigned =
      [{ job_id: 'j0', slot_id: a }, { job_id: 'j1', slot_id: b }];
    check(yes, result, false);
  }
  const no = graphInput([[0], [0], [1, 2]]);
  for (const [jobs, slots] of [[['j0','j0'], ['p::s0']], [['j0','unknown'], ['p::s0']],
    [['j0','j2'], ['p::s0']], [['j0','j1'], []], [['j0'], ['p::s0']]]) {
    const r = evaluate(no);
    for (const w of [r.proof, r.hall_witness]) {
      w.job_ids = jobs;
      w.neighbor_slot_ids = slots;
      w.deficiency = jobs.length - slots.length;
    }
    check(no, r, false);
  }
  const r = evaluate(no);
  delete r.partial_assignment.j2;
  r.max_matching_size = 1;
  r.proof.vertex_cover = { job_ids: [], slot_ids: ['p::s0'] };
  check(no, r, false);
});

test('digest binds replay to a specific snapshot, and expiry is rechecked independently', () => {
  const input = demo('relaxed');
  const legitimate = evaluate(input);
  check({ ...input, nowIso: '2026-12-19T04:00:00Z' }, legitimate, false);
  const copy = structuredClone(input);
  copy.providerSnapshots[0] = signSnapshot({ ...copy.providerSnapshots[0], expires_at: '2026-12-19T05:00:00Z' });
  check(copy, legitimate, false);
  const nested = demo();
  nested.jobs[0].requirements.cost_usd = 1000;
  expectBlocked(nested, 'UNEXPECTED_FIELD');
});

// Exhaustive enumeration includes leaving a job unmatched. The oracle never uses production edges.
function brute(rows, previous) {
  let size = -1, churn = Infinity;
  const used = new Set();
  function visit(j, moved) {
    if (j === rows.length) {
      if (used.size > size) { size = used.size; churn = moved; }
      else if (used.size === size) churn = Math.min(churn, moved);
      return;
    }
    visit(j + 1, moved);
    for (const s of rows[j]) if (!used.has(s)) {
      used.add(s);
      const old = previous['j' + j];
      visit(j + 1, moved + Number(old != null && old !== 'p::s' + s));
      used.delete(s);
    }
  }
  visit(0, 0);
  return { size, churn };
}

test('512 seeded graphs up to 6×6 agree with exhaustive cardinality, churn and raw Hall neighborhoods', () => {
  let seed = 0x34cafe;
  function random(n) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed / 2 ** 32) * n);
  }
  let full = 0;
  for (let k = 0; k < 512; k++) {
    const n = 1 + random(6), m = random(7), density = 1 + random(9);
    const rows = Array.from({ length: n }, () => Array.from({ length: m }, (_, s) => s).filter(() => random(10) < density));
    const previous = {};
    for (let j = 0; j < n; j++) if (random(4)) previous['j' + j] = 'p::s' + ((j + k) % 7);
    const truth = brute(rows, previous);
    const input = graphInput(rows, previous);
    const result = evaluate(input);
    assert.equal(result.status, truth.size === n ? 'FEASIBLE' : 'INFEASIBLE', 'seeded case ' + k);
    assert.equal(result.max_matching_size, truth.size);
    if (truth.size === n) {
      full++;
      assert.equal(result.reassignment_diff.churn_count, truth.churn);
      const moved = Object.entries(previous).filter(([j, s]) => result.assignment[j] !== s);
      assert.equal(moved.length, truth.churn);
    } else {
      const w = result.hall_witness;
      const slots = new Set(w.job_ids.flatMap(id => rows[Number(id.slice(1))]));
      assert.deepEqual(w.neighbor_slot_ids, [...slots].map(s => 'p::s' + s).sort());
      assert.ok(w.job_ids.length > slots.size);
    }
    check(input, result);
  }
  assert.ok(full > 50 && full < 450);
});
