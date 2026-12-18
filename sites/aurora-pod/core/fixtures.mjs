// Fixed replay clock. Pass this nowIso to both the evaluator and verifier.
// The fixture IDs are short aliases. Real providers keep their own provider_id.
import { SCHEMA_VERSION, signSnapshot } from './schema.mjs';

export const BASE_NOW_ISO = '2026-12-19T01:30:00Z';
export const DEFAULT_WINDOW_ID = '2027-01-15T14:00Z/2h';
const inventory = {
  aurora: [['tok-a1', 80, 'nvlink'], ['tok-a2', 80, 'pcie']],
  boreal: [['tok-b1', 80, 'nvlink'], ['tok-b2', 48, 'nvlink']],
};

function job(job_id, label, min_vram_gb = 80, interconnect = 'nvlink') {
  return { job_id, label, requirements: { min_vram_gb, interconnect, precision: 'bf16', region: 'us-east' } };
}

// Re-evaluating a fresh set of provider responses models a one-step relaxation.
// Never edit a verified edge or treat an old snapshot as a new response.
export function createDemoScenario(name = 'base') {
  if (!['base','relaxed','removed','fourth'].includes(name)) throw new RangeError('Unknown demo scenario');
  const jobs = [
    job('job-vision-eval', 'Vision Eval'),
    job('job-rlhf-rollout', 'RLHF Rollout'),
    job('job-kernel-bench', 'Kernel Bench', 80, name === 'base' ? 'nvlink' : 'any'),
  ];
  if (name === 'fourth') jobs.push(job('job-smoke', 'Smoke Test', 48, 'any'));
  const providerSnapshots = Object.entries(inventory).map(([provider_id, slots]) => signSnapshot({
    schema_version: SCHEMA_VERSION,
    provider_id, provider_name: provider_id === 'aurora' ? 'Aurora GPU Pod' : 'Boreal Grid',
    window_id: DEFAULT_WINDOW_ID,
    snapshot_version: name === 'removed' && provider_id === 'boreal' ? 'v2' : 'v1',
    issued_at: '2026-12-19T01:00:00Z', expires_at: '2026-12-19T04:00:00Z',
    auth_status: 'authorized', complete: true, timed_out: false,
    job_eligibility: jobs.map(({ job_id, requirements: req }) => {
      const tokens = slots.filter(([token, size, link]) =>
        !(name === 'removed' && token === 'tok-b1') &&
        size >= req.min_vram_gb && (link === req.interconnect || req.interconnect === 'any')
      ).map(([token]) => token);
      return { job_id, individual_green_light: tokens.length > 0, candidate_slot_tokens: tokens };
    }),
  }));
  const expectedVersions = Object.fromEntries(providerSnapshots.map(s => [s.provider_id, s.snapshot_version]));
  const input = { jobs, providerSnapshots, expectedVersions, nowIso: BASE_NOW_ISO };
  if (name === 'fourth') input.previousAssignment = {
    'job-vision-eval': 'aurora::tok-a1', 'job-rlhf-rollout': 'boreal::tok-b1', 'job-kernel-bench': 'aurora::tok-a2',
  };
  return input;
}

const faults = {
  tampered_digest(s) { s.integrity.digest = '0'.repeat(64); },
  auth_revoked(s) { s.auth_status = 'revoked'; },
  auth_denied(s) { s.auth_status = 'denied'; },
  incomplete_candidates(s) { s.complete = false; },
  version_mismatch(s) { s.snapshot_version = 'v9'; },
  expired_snapshot(s) { s.expires_at = BASE_NOW_ISO; },
  provider_timeout(s) { s.timed_out = true; },
  missing_field(s) { delete s.expires_at; },
  window_mismatch(s) { s.window_id = 'other-window'; },
  unsupported_schema(s) { s.schema_version = 'commitment-snapshot/v2'; },
};

export function createFaultScenario(name) {
  if (!Object.hasOwn(faults, name)) throw new RangeError('Unknown fault');
  const input = createDemoScenario();
  const snapshot = input.providerSnapshots[1];
  faults[name](snapshot);
  if (name !== 'tampered_digest') input.providerSnapshots[1] = signSnapshot(snapshot);
  return input;
}

export const DEMO_SCENARIOS = Object.fromEntries(
  ['base','relaxed','removed','fourth'].map(name => [name, createDemoScenario(name)]));
export const FAULT_SCENARIOS = Object.fromEntries(
  Object.keys(faults).map(name => [name, createFaultScenario(name)]));

// Public scenario IDs used by the auditor's inject_demo_scenario action.
const demoNames = {
  paradox_three_green_two_gpus: 'base',
  rescue_relax_kernel_pcie: 'relaxed',
  cascade_drop_boreal_b1: 'removed',
  min_churn_four_jobs: 'fourth',
};
export function createScenario(id) {
  if (Object.hasOwn(demoNames, id)) return createDemoScenario(demoNames[id]);
  if (typeof id === 'string' && id.startsWith('fault_')) return createFaultScenario(id.slice(6));
  throw new RangeError('Unknown replay scenario');
}
