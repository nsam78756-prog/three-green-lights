import { isRecord, validateCommitmentInputs } from './schema.mjs';

function buildGraph(jobIds, snapshots) {
  const slots = new Map(jobIds.map(j => [j, new Set()]));
  for (const { provider_id, job_eligibility } of snapshots) {
    for (const { job_id, candidate_slot_tokens } of job_eligibility) {
      for (const token of candidate_slot_tokens) slots.get(job_id).add(provider_id + '::' + token);
    }
  }
  const adjacency = Object.fromEntries(jobIds.map(j => [j, [...slots.get(j)].sort()]));
  return { job_ids: jobIds, slot_ids: [...new Set(Object.values(adjacency).flat())].sort(), adjacency };
}

// Successive shortest augmenting paths. A changed prior edge costs one, a new
// task costs zero. Displacing an incumbent refunds its old cost. Negative
// reverse costs require re-relaxing visited jobs, not a greedy lock on old edges.
// Each successful prefix is cheapest for the jobs matched so far, so there is
// no negative cycle. Sorted roots/slots and first equal-cost path break ties.
function match({ job_ids, adjacency }, previous) {
  const byJob = new Map(), owner = new Map();
  const cost = (job, slot) => Number(Object.hasOwn(previous, job) && previous[job] !== slot);
  for (const root of job_ids) {
    const dist = new Map([[root, 0]]), parent = new Map();
    const queue = [root], queued = new Set(queue);
    let best = Infinity, lastJob, freeSlot;
    for (let i = 0; i < queue.length; i++) {
      const job = queue[i];
      queued.delete(job);
      for (const slot of adjacency[job]) {
        const next = owner.get(slot);
        if (next === job) continue;
        const price = dist.get(job) + cost(job, slot);
        if (next === undefined) {
          if (price < best) {
            best = price;
            lastJob = job;
            freeSlot = slot;
          }
          continue;
        }
        const delta = price - cost(next, slot);
        if (delta >= (dist.get(next) ?? Infinity)) continue;
        dist.set(next, delta);
        parent.set(next, job);
        if (!queued.has(next)) {
          queued.add(next);
          queue.push(next);
        }
      }
    }
    while (lastJob !== undefined) {
      const old = byJob.get(lastJob);
      byJob.set(lastJob, freeSlot);
      owner.set(freeSlot, lastJob);
      freeSlot = old;
      lastJob = parent.get(lastJob);
    }
  }
  return { byJob, owner };
}

// A single unmatched root gives a compact Hall witness (not necessarily
// globally smallest). ALL unmatched roots give the dual minimum vertex cover,
// which lets a verifier check maximum cardinality without solving anything.
function reachable(roots, adjacency, owner) {
  const jobs = new Set(roots), slots = new Set();
  const queue = [...roots];
  for (let i = 0; i < queue.length; i++) {
    for (const slot of adjacency[queue[i]]) {
      slots.add(slot);
      const holder = owner.get(slot);
      if (!jobs.has(holder)) {
        jobs.add(holder);
        queue.push(holder);
      }
    }
  }
  return { jobs, slots };
}

function difference(edges, previous) {
  const kept = [], moved = [], newly_assigned = [];
  for (const edge of edges) {
    const { job_id, slot_id } = edge;
    if (!Object.hasOwn(previous, job_id)) newly_assigned.push(edge);
    else if (previous[job_id] === slot_id) kept.push(edge);
    else moved.push({ ...edge, previous_slot_id: previous[job_id] });
  }
  return { kept, moved, newly_assigned, churn_count: moved.length };
}

export function evaluateJointCommitment(input = {}) {
  const { valid, reasons, snapshots, jobIds, audit_meta } = validateCommitmentInputs(input);
  if (!valid) {
    // Untrusted data must not paint any green lights.
    return { status: 'CANNOT_CONFIRM', reasons, individual_green_lights: {}, audit_meta };
  }
  const previous = isRecord(input.previousAssignment) ? input.previousAssignment : {};
  const graph = buildGraph(jobIds, snapshots);
  const individual_green_lights = Object.fromEntries(jobIds.map(j => [j, graph.adjacency[j].length !== 0]));
  const { byJob, owner } = match(graph, previous);
  const common = { individual_green_lights, graph, audit_meta, max_matching_size: byJob.size };
  const pairs = jobIds.filter(j => byJob.has(j)).map(j => [j, byJob.get(j)]);
  if (byJob.size === jobIds.length) {
    const edges = pairs.map(([job_id, slot_id]) => ({ job_id, slot_id }));
    return {
      ...common, status: 'FEASIBLE', assignment: Object.fromEntries(pairs), assignment_list: edges,
      reassignment_diff: difference(edges, previous), proof: { kind: 'MATCHING', edges },
    };
  }

  const roots = jobIds.filter(j => !byJob.has(j));
  const all = reachable(roots, graph.adjacency, owner);
  const one = roots.length === 1 ? all : reachable([roots[0]], graph.adjacency, owner);
  const job_ids = [...one.jobs].sort(), neighbor_slot_ids = [...one.slots].sort();
  const deficiency = job_ids.length - neighbor_slot_ids.length;
  const hall_witness = {
    job_ids, neighbor_slot_ids, deficiency,
    human_summary: job_ids.length + ' Jobs vs ' + neighbor_slot_ids.length +
      ' Eligible GPUs in these snapshots (short by ' + deficiency + ').',
  };
  const vertex_cover = { job_ids: jobIds.filter(j => !all.jobs.has(j)), slot_ids: [...all.slots].sort() };
  return {
    ...common, status: 'INFEASIBLE', partial_assignment: Object.fromEntries(pairs), hall_witness,
    proof: { kind: 'HALL_WITNESS', job_ids, neighbor_slot_ids, deficiency, vertex_cover },
  };
}
