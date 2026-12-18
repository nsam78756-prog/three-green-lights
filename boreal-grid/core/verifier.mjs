// No import of matcher.mjs. Rebuild every edge from the raw eligible rows.
// Verify a lower bound (disjoint matching) and upper bound (vertex cover) of
// equal size. No search or trust in the solver's reported graph is needed.
import { isRecord, validateCommitmentInputs } from './schema.mjs';

function exactSet(list, expected) {
  return Array.isArray(list) && list.length === expected.size &&
    new Set(list).size === list.length && list.every(x => expected.has(x));
}

function sameFields(actual, expected) {
  return isRecord(actual) && Object.keys(actual).length === Object.keys(expected).length &&
    Object.entries(expected).every(([k, v]) => Object.hasOwn(actual, k) && actual[k] === v);
}

function validMatching(assignment, neighbors, size) {
  if (!isRecord(assignment) || Object.keys(assignment).length !== size) return false;
  return new Set(Object.values(assignment)).size === size &&
    Object.entries(assignment).every(([j, s]) => neighbors.get(j)?.has(s));
}

function sameEdges(edges, assignment) {
  return Array.isArray(edges) && isRecord(assignment) &&
    exactSet(edges.map(e => e?.job_id), new Set(Object.keys(assignment))) &&
    edges.every(e => e.slot_id === assignment[e.job_id]);
}

function validCover(cover, neighbors, slots, size) {
  if (!Array.isArray(cover?.job_ids) || !Array.isArray(cover.slot_ids)) return false;
  const left = new Set(cover.job_ids), right = new Set(cover.slot_ids);
  if (left.size + right.size !== size || left.size !== cover.job_ids.length ||
      right.size !== cover.slot_ids.length || cover.job_ids.some(j => !neighbors.has(j)) ||
      cover.slot_ids.some(s => !slots.has(s))) return false;
  for (const [j, candidates] of neighbors) {
    if (!left.has(j)) for (const s of candidates) if (!right.has(s)) return false;
  }
  return true;
}

function checkHall(claim, neighbors, check) {
  const w = claim.hall_witness;
  const jobs = Array.isArray(w?.job_ids) ? w.job_ids : [];
  const known = jobs.length > 0 && new Set(jobs).size === jobs.length && jobs.every(j => neighbors.has(j));
  check('hall_jobs', known, 'Witness jobs must be nonempty, distinct and requested.');
  if (!known) return;
  const actual = new Set();
  for (const j of jobs) for (const slot of neighbors.get(j)) actual.add(slot);
  check('hall_neighbors', exactSet(w.neighbor_slot_ids, actual), 'Check the entire neighborhood, including every provider.');
  const deficit = jobs.length - actual.size;
  check('hall_deficiency', deficit > 0 && w.deficiency === deficit, 'The job count must strictly exceed capacity.');
  const proof = claim.proof;
  check('hall_proof', proof?.kind === 'HALL_WITNESS' && exactSet(proof.job_ids, new Set(jobs)) &&
    exactSet(proof.neighbor_slot_ids, actual) && proof.deficiency === deficit, 'Witness and proof must agree.');
}

// History is optional. Without it only consistency of the diff can be checked,
// not historical accuracy or the optimality of the churn count.
function validDiff(diff, assignment, previous) {
  if (!Array.isArray(diff?.kept) || !Array.isArray(diff.moved) || !Array.isArray(diff.newly_assigned) ||
      diff.churn_count !== diff.moved.length ||
      !sameEdges([...diff.kept, ...diff.moved, ...diff.newly_assigned], assignment)) return false;
  return diff.moved.every(e => typeof e.previous_slot_id === 'string' && e.previous_slot_id !== e.slot_id &&
    (!isRecord(previous) || previous[e.job_id] === e.previous_slot_id)) &&
    (!isRecord(previous) || (diff.kept.every(e => previous[e.job_id] === e.slot_id) &&
      diff.newly_assigned.every(e => !Object.hasOwn(previous, e.job_id))));
}

export function verifyCommitmentResult(input = {}) {
  const claim = input?.claimedResult;
  const checks = [], errors = [];
  const check = (id, value, detail) => {
    const ok = Boolean(value);
    checks.push({ id, ok, detail });
    if (!ok) errors.push(id + ': ' + detail);
  };
  const status = claim?.status;
  const result = () => ({ verified: !errors.length, verdict_checked: status ?? null, checks, errors });
  const { valid, reasons, jobIds, snapshots, audit_meta } = validateCommitmentInputs(input);
  if (status === 'CANNOT_CONFIRM') {
    check('input_failure', !valid && reasons.length > 0, 'Refusal requires a real input failure.');
    check('reasons', Array.isArray(claim.reasons) && claim.reasons.length === reasons.length &&
      reasons.every((r, i) => sameFields(claim.reasons[i], r)), 'Failure codes must match fresh validation.');
    check('withheld', ['assignment','assignment_list','partial_assignment','proof','graph','hall_witness','max_matching_size']
      .every(k => !Object.hasOwn(claim, k)) && sameFields(claim.individual_green_lights, {}),
      'Unconfirmed data cannot carry a conclusive allocation.');
    return result();
  }
  check('status', status === 'FEASIBLE' || status === 'INFEASIBLE', 'Expected a supported verdict.');
  check('inputs', valid, valid ? 'Input checks passed.' : reasons.map(r => r.code).join(', '));
  if (errors.length) return result();

  const meta = claim.audit_meta;
  check('snapshot_binding', meta?.window_id === audit_meta.window_id && meta.jobs_digest === audit_meta.jobs_digest &&
    Array.isArray(meta.providers) && meta.providers.length === audit_meta.providers.length &&
    audit_meta.providers.every((p, i) => sameFields(meta.providers[i], p)),
    'The job request, window, provider versions and digests must match the original inputs.');
  const neighbors = new Map(jobIds.map(j => [j, new Set()]));
  const slots = new Set();
  for (const s of snapshots) {
    for (const row of s.job_eligibility) for (const token of row.candidate_slot_tokens) {
      const key = s.provider_id + '::' + token;
      neighbors.get(row.job_id).add(key);
      slots.add(key);
    }
  }
  const graph = claim.graph;
  check('graph', exactSet(graph?.job_ids, new Set(jobIds)) && exactSet(graph.slot_ids, slots) &&
    isRecord(graph.adjacency) && Object.keys(graph.adjacency).length === jobIds.length &&
    jobIds.every(j => exactSet(graph.adjacency[j], neighbors.get(j))), 'Published graph must match the raw offers.');
  const lights = Object.fromEntries(jobIds.map(j => [j, neighbors.get(j).size > 0]));
  check('individual', sameFields(claim.individual_green_lights, lights), 'Each light must match individual availability.');

  if (status === 'FEASIBLE') {
    check('matching', validMatching(claim.assignment, neighbors, jobIds.length) &&
      claim.max_matching_size === jobIds.length && !('hall_witness' in claim) && !('partial_assignment' in claim),
      'Each job needs one eligible, exclusive slot.');
    check('edges', claim.proof?.kind === 'MATCHING' && sameEdges(claim.proof.edges, claim.assignment) &&
      sameEdges(claim.assignment_list, claim.assignment), 'All matching representations must agree.');
    check('diff', validDiff(claim.reassignment_diff, claim.assignment, input.previousAssignment),
      'Reassignment categories must partition the assignment and agree with supplied history.');
  } else {
    checkHall(claim, neighbors, check);
    const size = claim.max_matching_size;
    check('lower_bound', size < jobIds.length && validMatching(claim.partial_assignment, neighbors, size) &&
      !('assignment' in claim) && !('assignment_list' in claim), 'Verify the reported partial matching.');
    check('upper_bound', validCover(claim.proof?.vertex_cover, neighbors, slots, size),
      'A vertex cover of the same size rules out any larger matching.');
  }
  return result();
}
