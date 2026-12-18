import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { text } from 'node:stream/consumers';
import { once } from 'node:events';
import { createDemoScenario, createFaultScenario, FAULT_SCENARIOS } from '../fixtures.mjs';
import { signSnapshot } from '../schema.mjs';
import { evaluateJointCommitment } from '../matcher.mjs';
import { verifyCommitmentResult } from '../verifier.mjs';

const cli = fileURLToPath(new URL('../cli.mjs', import.meta.url));

function run(args, input = '', expected = 0) {
  const result = spawnSync(process.execPath, [cli, ...args], {
    input, encoding: 'utf8', timeout: 15_000, maxBuffer: 4 * 1024 * 1024,
  });
  assert.ifError(result.error);
  assert.equal(result.status, expected, args.join(' ') + '\n' + result.stderr);
  return result;
}

const scenarios = {
  paradox_three_green_two_gpus: 'INFEASIBLE',
  rescue_relax_kernel_pcie: 'FEASIBLE',
  cascade_drop_boreal_b1: 'INFEASIBLE',
  min_churn_four_jobs: 'FEASIBLE',
  ...Object.fromEntries(Object.keys(FAULT_SCENARIOS).map(name => ['fault_' + name, 'CANNOT_CONFIRM'])),
};

test('all 14 site scenarios round-trip through real demo | verify - processes', async () => {
  assert.equal(Object.keys(scenarios).length, 14);
  for (const [id, verdict] of Object.entries(scenarios)) {
    const demo = spawn(process.execPath, [cli, 'demo', id], { timeout: 15_000 });
    const verify = spawn(process.execPath, [cli, 'verify', '-', '--json'], { timeout: 15_000 });
    const done = Promise.all([
      once(demo, 'close'), once(verify, 'close'), text(verify.stdout), text(demo.stderr), text(verify.stderr),
    ]);
    demo.stdout.pipe(verify.stdin);
    const [[sent], [received], stdout, producerError, verifierError] = await done;
    assert.equal(sent, 0, id + ': ' + producerError);
    assert.equal(received, 0, id + ': ' + verifierError);
    const report = JSON.parse(stdout);
    assert.equal(report.verdict_checked, verdict, id);
    assert.equal(report.verified, true, id);
    assert.ok(report.checks.length && report.checks.every(c => c.ok));
    assert.deepEqual(report.errors, []);
  }
});

test('default demo, aliases, check table and machine-readable help', () => {
  const first = JSON.parse(run(['demo']).stdout);
  assert.equal(first.protocol, 'three-green-lights/v1');
  assert.equal(first.claimedResult.status, 'INFEASIBLE');
  assert.deepEqual(first.input, createDemoScenario());
  assert.equal(JSON.parse(run(['demo', 'relaxed']).stdout).claimedResult.status, 'FEASIBLE');
  assert.equal(JSON.parse(run(['demo', 'auth_revoked']).stdout).claimedResult.status, 'CANNOT_CONFIRM');
  first.advisory_verifier_output = { verified: false, errors: ['DO_NOT_TRUST_THIS'] };
  const { stdout } = run(['verify', '-'], JSON.stringify(first));
  assert.match(stdout, /VERIFIED.*INFEASIBLE/);
  assert.match(stdout, /PASS\s+hall_neighbors/);
  assert.match(stdout, /PASS\s+upper_bound/);
  assert.doesNotMatch(stdout, /DO_NOT_TRUST_THIS/);
  assert.match(run(['--help']).stdout, /verify/);
  assert.ok(JSON.parse(run(['--json', '--help']).stdout).usage);
});

test('audit reads a custom file or stdin, then verify replays only input and claimedResult', t => {
  const dir = mkdtempSync(join(import.meta.dirname, '.cli-test-'));
  const path = join(dir, 'bundle with spaces.json');
  t.after(() => {
    unlinkSync(path);
    rmdirSync(dir);
  });
  const input = makeGraph(30, false);
  writeFileSync(path, '\uFEFF' + JSON.stringify(input));
  const file = run(['audit', path]).stdout;
  assert.deepEqual(JSON.parse(run(['audit', '-'], JSON.stringify(input)).stdout), JSON.parse(file));
  const bundle = JSON.parse(file);
  assert.deepEqual(bundle.input, input);
  assert.equal(bundle.claimedResult.status, 'FEASIBLE');
  assert.equal(bundle.claimedResult.max_matching_size, 30);
  assert.equal(bundle.advisory_verifier_output.verified, true);
  writeFileSync(path, JSON.stringify({ input, claimedResult: bundle.claimedResult }));
  const report = JSON.parse(run(['--json', 'verify', path]).stdout);
  assert.equal(report.verified, true);
  assert.equal(report.verdict_checked, 'FEASIBLE');
});

test('tampered slot, omitted neighbor and altered digest exit 1 even with a forged success report', () => {
  for (const [id, alter, failed] of [
    ['relaxed', b => { b.claimedResult.assignment['job-kernel-bench'] = 'aurora::missing'; }, 'matching'],
    ['base', b => b.claimedResult.hall_witness.neighbor_slot_ids.pop(), 'hall_neighbors'],
    ['base', b => { b.input.providerSnapshots[0].integrity.digest = 'a'.repeat(64); }, 'inputs'],
  ]) {
    const b = JSON.parse(run(['demo', id]).stdout);
    alter(b);
    b.advisory_verifier_output = { verified: true, checks: [], errors: [] };
    const report = JSON.parse(run(['verify', '--json', '-'], JSON.stringify(b), 1).stdout);
    assert.equal(report.verified, false);
    assert.ok(report.checks.some(c => !c.ok && c.id === failed));
    assert.ok(report.errors.length > 0);
  }
  assert.match(run(['verify', '-'], '{}', 1).stdout, /REJECTED/);
});

test('usage, file and JSON errors return 2 without echoing the payload', () => {
  for (const args of [[], ['verify'], ['audit'], ['demo','unknown'], ['verify','a','b'],
    ['demo','--bogus'], ['other'], ['verify','no-such-proof-file.json'], ['audit','-'], ['verify','-']]) {
    const { stdout, stderr } = run([...args, '--json'], '{"NEVER_ECHO_THIS":', 2);
    assert.equal(stdout, '');
    assert.doesNotMatch(stderr, /NEVER_ECHO_THIS/);
    assert.ok(JSON.parse(stderr).error);
  }
});

// In a blocked graph the first k+1 jobs can only use k slots. The remaining
// jobs can all use the other half. This gives an independent optimum of n-1.
function makeGraph(n, blocked) {
  const jobs = Array.from({ length: n }, (_, i) => ({ job_id: 'job-' + i }));
  const slots = jobs.map((_, i) => 'token-' + i);
  const k = Math.floor(n / 2);
  const rows = jobs.map(({ job_id }, i) => ({
    job_id, individual_green_light: true,
    candidate_slot_tokens: !blocked ? slots : i <= k ? slots.slice(0, k) : slots.slice(k),
  }));
  const snapshot = signSnapshot({
    ...createDemoScenario().providerSnapshots[0], provider_id: 'pool', job_eligibility: rows,
  });
  return {
    jobs, providerSnapshots: [snapshot], expectedVersions: { pool: 'v1' }, nowIso: '2026-12-19T02:00:00Z',
    previousAssignment: Object.fromEntries(jobs.map(({ job_id }, i) => [job_id, 'pool::' + slots[n - 1 - i]])),
  };
}

for (const size of [30, 40]) {
  test(size + 'x' + size + ' dense and capacity-constrained graphs certify the exact optimum', t => {
    for (const blocked of [false, true]) {
      const input = makeGraph(size, blocked);
      const begin = performance.now();
      const r = evaluateJointCommitment(input);
      const verdict = verifyCommitmentResult({ ...input, claimedResult: r });
      const ms = performance.now() - begin;
      t.diagnostic(size + 'x' + size + ' ' + r.status + ' solve + verify: ' + ms.toFixed(2) + ' ms');
      assert.ok(ms < 5000, 'Unexpected stall in solve + verify');
      assert.equal(verdict.verified, true, verdict.errors.join(', '));
      assert.equal(r.max_matching_size, blocked ? size - 1 : size);
      if (!blocked) {
        assert.equal(r.status, 'FEASIBLE');
        assert.deepEqual(r.assignment, input.previousAssignment);
        assert.equal(r.reassignment_diff.churn_count, 0);
      } else {
        assert.equal(r.status, 'INFEASIBLE');
        assert.equal(r.hall_witness.job_ids.length, size / 2 + 1);
        assert.equal(r.hall_witness.neighbor_slot_ids.length, size / 2);
        assert.equal(r.hall_witness.deficiency, 1);
        const cover = r.proof.vertex_cover;
        assert.equal(cover.job_ids.length + cover.slot_ids.length, size - 1);
        for (const row of input.providerSnapshots[0].job_eligibility) {
          assert.ok(cover.job_ids.includes(row.job_id) ||
            row.candidate_slot_tokens.every(s => cover.slot_ids.includes('pool::' + s)));
        }
      }
    }
  });
}

test('256 seeded corruptions in eight families are rejected by the intended checks', () => {
  let seed = 0x52a8e73d;
  function pick(array) {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return array[Math.floor(seed / 2 ** 32 * array.length)];
  }
  const faults = Object.keys(FAULT_SCENARIOS);
  const mutations = [
    ['matching', (i, r) => {
      const job = pick(i.jobs).job_id;
      r.assignment[job] = 'pool::invented-' + job;
    }],
    ['matching', (i, r) => {
      const job = pick(i.jobs);
      const other = pick(i.jobs.filter(j => j !== job));
      r.assignment[job.job_id] = r.assignment[other.job_id];
    }],
    ['hall_neighbors', (i, r) => {
      const slots = r.hall_witness.neighbor_slot_ids;
      slots.splice(slots.indexOf(pick(slots)), 1);
      r.proof.neighbor_slot_ids = [...slots];
    }],
    ['upper_bound', (i, r) => {
      const cover = r.proof.vertex_cover;
      const j = pick(i.jobs.filter(j => !cover.job_ids.includes(j.job_id)));
      cover.slot_ids.pop();
      cover.job_ids.push(j.job_id); // Same reported cardinality, uncovered edges.
    }],
    ['snapshot_binding', (i, r) => {
      const hash = [...r.audit_meta.jobs_digest];
      const k = pick([...hash.keys()]);
      hash[k] = hash[k] === '0' ? '1' : '0';
      r.audit_meta.jobs_digest = hash.join('');
    }],
    ['inputs', i => {
      const s = i.providerSnapshots[0];
      i.providerSnapshots[0] = signSnapshot({ ...s, expires_at: i.nowIso });
    }],
    ['inputs', i => {
      const s = i.providerSnapshots[0];
      pick(s.job_eligibility).undeclared = true;
      i.providerSnapshots[0] = signSnapshot(s);
    }],
    ['reasons', (i, r) => { pick(r.reasons).code = 'INVENTED'; }],
  ];
  for (let round = 0; round < 32; round++) {
    const n = pick([4, 6, 8, 10, 12, 14, 16, 18]);
    for (const [index, [check, alter]] of mutations.entries()) {
      const input = check === 'reasons' ? createFaultScenario(pick(faults)) : makeGraph(n, index === 2 || index === 3);
      const claimedResult = JSON.parse(JSON.stringify(evaluateJointCommitment(input)));
      assert.equal(verifyCommitmentResult({ ...input, claimedResult }).verified, true);
      alter(input, claimedResult);
      const rejected = verifyCommitmentResult({ ...input, claimedResult });
      const message = 'round ' + round + ', mutation ' + index + ', seed ' + seed;
      assert.equal(rejected.verified, false, message);
      assert.ok(rejected.checks.some(c => !c.ok && c.id === check), message);
    }
  }
});
