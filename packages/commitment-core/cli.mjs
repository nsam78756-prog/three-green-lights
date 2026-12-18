#!/usr/bin/env node
// Offline proof replay. Only demo and audit load the solver.
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { isRecord } from './schema.mjs';
import { verifyCommitmentResult } from './verifier.mjs';

const usage = [
  'node packages/commitment-core/cli.mjs verify <file.json | -> [--json]',
  'node packages/commitment-core/cli.mjs demo [scenario_id]',
  'node packages/commitment-core/cli.mjs audit <input.json | ->',
];
const defaultScenario = 'paradox_three_green_two_gpus';

async function help(json) {
  const { DEMO_SCENARIOS, FAULT_SCENARIOS } = await import('./fixtures.mjs');
  const scenarios = [...Object.keys(DEMO_SCENARIOS), ...Object.keys(FAULT_SCENARIOS)];
  const notes = [
    'Use - for stdin. Runs offline with Node.js 22, no installation or API key required.',
    'verify checks input + claimedResult at input.nowIso. Embedded verifier reports are ignored.',
    'A verified INFEASIBLE or CANNOT_CONFIRM is a valid proof, not permission to dispatch.',
    'This verifies consistency, not provider identity, real inventory or live authorization.',
    'demo emits a JSON bundle. The default is base. Web scenario IDs are also accepted.',
    'audit reads jobs, providerSnapshots, nowIso and optional expectedVersions / previousAssignment.',
    'The output bundle includes your input. Use only data you intend to share.',
    'Exit 0 = verified, 1 = rejected, 2 = usage, input or file error. Diagnostics go to stderr.',
  ];
  if (json) console.log(JSON.stringify({ usage, scenarios, notes }));
  else console.log(['Three Green Lights · Offline proof verifier', '', ...usage, '',
    'Scenarios: ' + scenarios.join(', '), '', ...notes].join('\n'));
}

class InputError extends Error {}

function readJson(source) {
  let bytes;
  try {
    bytes = readFileSync(source === '-' ? 0 : source);
  } catch {
    throw new InputError('Cannot read input. Supply a readable JSON file or - for stdin.');
  }
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    // A native JSON parser error may contain excerpts from private input.
    throw new InputError('Invalid JSON. Expected one UTF-8 JSON document.');
  }
}

function replay(bundle) {
  // Deliberately ignore advisory_verifier_output, mode and other UI metadata.
  const { input, claimedResult } = bundle ?? {};
  if (!isRecord(input) || !isRecord(claimedResult)) {
    const detail = 'A proof bundle requires input and claimedResult objects.';
    return {
      verified: false, verdict_checked: null,
      checks: [{ id: 'bundle', ok: false, detail }], errors: [detail],
    };
  }
  return verifyCommitmentResult({ ...input, claimedResult });
}

function printTable(report, claim) {
  const status = ['FEASIBLE', 'INFEASIBLE', 'CANNOT_CONFIRM'].includes(report.verdict_checked)
    ? report.verdict_checked : 'UNKNOWN';
  const passed = report.checks.filter(c => c.ok).length;
  console.log((report.verified ? 'VERIFIED' : 'REJECTED') + '  ' + status +
    '  (' + passed + '/' + report.checks.length + ' checks passed)');
  const width = Math.max(5, ...report.checks.map(c => c.id.length));
  console.log('\nRESULT  ' + 'CHECK'.padEnd(width) + '  DETAIL');
  for (const { id, ok, detail } of report.checks) {
    console.log((ok ? 'PASS' : 'FAIL') + '    ' + id.padEnd(width) + '  ' + detail);
  }
  if (!report.verified) return;
  if (status === 'CANNOT_CONFIRM') {
    console.log('\nRefusal verified. Reasons: ' + claim.reasons.map(r => r.code).join(', '));
  } else if (status === 'INFEASIBLE') {
    const w = claim.hall_witness;
    console.log('\nHall witness: ' + w.job_ids.length + ' jobs > ' + w.neighbor_slot_ids.length +
      ' eligible slots. Maximum matching: ' + claim.max_matching_size + '.');
  } else {
    console.log('\nExclusive assignments: ' + claim.max_matching_size + '.');
  }
}

async function demoInput(id) {
  const { DEMO_SCENARIOS, FAULT_SCENARIOS, createScenario } = await import('./fixtures.mjs');
  if (Object.hasOwn(DEMO_SCENARIOS, id)) return DEMO_SCENARIOS[id];
  if (Object.hasOwn(FAULT_SCENARIOS, id)) return FAULT_SCENARIOS[id];
  try {
    return createScenario(id);
  } catch (error) {
    if (error instanceof RangeError) throw new InputError('Unknown demo scenario. See --help for names.');
    throw error;
  }
}

async function main() {
  let args;
  try {
    args = parseArgs({
      allowPositionals: true,
      options: { json: { type: 'boolean' }, help: { type: 'boolean', short: 'h' } },
    });
  } catch {
    throw new InputError('Invalid option. See --help for usage.');
  }
  const { json } = args.values;
  if (args.values.help) return help(json);
  const [command, source, extra] = args.positionals;
  if (!['verify', 'audit', 'demo'].includes(command) || extra !== undefined ||
      (command !== 'demo' && !source)) {
    throw new InputError('Expected verify <file | ->, audit <file | -> or demo [scenario_id]. See --help.');
  }

  if (command === 'verify') {
    const bundle = readJson(source);
    const result = replay(bundle);
    if (json) console.log(JSON.stringify(result));
    else printTable(result, bundle?.claimedResult);
    process.exitCode = result.verified ? 0 : 1;
    return;
  }

  const demo = command === 'demo';
  const input = demo ? await demoInput(source ?? defaultScenario) : readJson(source);
  if (!isRecord(input)) throw new InputError('Expected an audit input object.');
  const { evaluateJointCommitment } = await import('./matcher.mjs');
  const claimedResult = evaluateJointCommitment(input);
  const verified = replay({ input, claimedResult });
  const bundle = {
    protocol: 'three-green-lights/v1',
    mode: demo ? 'replay' : 'offline',
    scenario_id: demo ? source ?? defaultScenario : 'custom',
    input, claimedResult, advisory_verifier_output: verified,
  };
  console.log(JSON.stringify(bundle, null, json ? 0 : 2));
  process.exitCode = verified.verified ? 0 : 1;
}

try {
  await main();
} catch (error) {
  const message = error instanceof InputError ? error.message : 'Could not process this proof or audit input.';
  console.error(process.argv.slice(2).includes('--json') ? JSON.stringify({ error: message }) : message);
  process.exitCode = 2;
}
