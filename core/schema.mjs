// v1 hashes UTF-8 JSON, sorting object keys by UTF-16 code unit and preserving
// array order (including repeated tokens). Normalize edges only AFTER checking.
// This unkeyed checksum detects changes. It does not authenticate a provider.
export const SCHEMA_VERSION = 'commitment-snapshot/v1';
const ALGORITHM = 'sha256-canonical-v1';

export const isRecord = value => value !== null && typeof value === 'object' &&
  (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);

function canonical(value) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value)) {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return '[' + Array.from(value, canonical).join(',') + ']';
  }
  if (!isRecord(value)) throw new TypeError('Expected JSON data');
  return '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}';
}

// SHA-256 (FIPS 180-4). The Uint32Array assignments retain the low 32 bits.
const K = new Uint32Array([
  0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
  0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
  0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
  0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
  0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
  0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
  0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
  0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2,
]);
const rotate = (x, n) => (x >>> n) | (x << (32 - n));

function sha256(text) {
  const bytes = new TextEncoder().encode(text);
  const block = new Uint8Array(Math.ceil((bytes.length + 9) / 64) * 64);
  block.set(bytes);
  block[bytes.length] = 0x80;
  const view = new DataView(block.buffer);
  view.setUint32(block.length - 8, Math.floor(bytes.length / 0x20000000));
  view.setUint32(block.length - 4, bytes.length * 8);
  const state = new Uint32Array([
    0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19,
  ]);
  const w = new Uint32Array(64);
  for (let offset = 0; offset < block.length; offset += 64) {
    for (let t = 0; t < 16; t++) w[t] = view.getUint32(offset + 4 * t);
    for (let t = 16; t < 64; t++) {
      const x = w[t - 15], y = w[t - 2];
      const s0 = rotate(x, 7) ^ rotate(x, 18) ^ (x >>> 3);
      const s1 = rotate(y, 17) ^ rotate(y, 19) ^ (y >>> 10);
      w[t] = w[t - 16] + s0 + w[t - 7] + s1;
    }
    let [a,b,c,d,e,f,g,h] = state;
    for (let t = 0; t < 64; t++) {
      const sum1 = rotate(e, 6) ^ rotate(e, 11) ^ rotate(e, 25);
      const sum0 = rotate(a, 2) ^ rotate(a, 13) ^ rotate(a, 22);
      const t1 = h + sum1 + ((e & f) ^ (~e & g)) + K[t] + w[t];
      const t2 = sum0 + ((a & b) ^ (a & c) ^ (b & c));
      h = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    const next = [a,b,c,d,e,f,g,h];
    for (let i = 0; i < 8; i++) state[i] += next[i];
  }
  return Array.from(state, x => x.toString(16).padStart(8, '0')).join('');
}

export function computeSnapshotDigest(snapshotWithoutIntegrity) {
  return sha256(canonical(snapshotWithoutIntegrity));
}

export function signSnapshot(snapshot) {
  const { integrity, ...body } = snapshot;
  return { ...body, integrity: { algorithm: ALGORITHM, digest: computeSnapshotDigest(body) } };
}

export function verifySnapshotIntegrity(snapshot) {
  try {
    if (!isRecord(snapshot)) return false;
    const { integrity, ...body } = snapshot;
    return isRecord(integrity) && integrity.algorithm === ALGORITHM &&
      Object.keys(integrity).length === 2 && integrity.digest === computeSnapshotDigest(body);
  } catch {
    return false;
  }
}

const string = x => typeof x === 'string' && x.trim() !== '';
const id = x => typeof x === 'string' && /^[a-zA-Z0-9_.-]+$/.test(x);
const version = x => string(x) || (Number.isSafeInteger(x) && x >= 0);
const required = ['schema_version','provider_id','provider_name','window_id','snapshot_version',
  'issued_at','expires_at','auth_status','complete','timed_out','job_eligibility','integrity'];
const jobFields = ['job_id','id','job_name','name','label','title','description','window_id',
  'min_vram_gb','requires_nvlink','allow_pcie','requirements'];
const requirementFields = ['min_vram_gb', 'interconnect', 'precision', 'region'];
const eligibilityFields = ['job_id','individual_green_light','candidate_slot_tokens'];

// Explicit zones, millisecond precision and real calendar dates only. Date.parse
// alone rolls some impossible dates into the following month.
function millis(iso) {
  if (typeof iso !== 'string' ||
      !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(iso)) return NaN;
  const day = iso.slice(0, 10);
  const date = new Date(day + 'T00:00:00Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== day) return NaN;
  return Date.parse(iso);
}

// Both solver and verifier use exactly this input policy. Never accept a missing
// eligibility row as a negative offer. A known empty list is a valid negative.
export function validateCommitmentInputs(input = {}) {
  const { jobs, providerSnapshots, nowIso, expectedVersions = null } = input ?? {};
  const reasons = [];
  const ids = new Set(), providers = new Map();
  const now = millis(nowIso);
  let windowId;
  const fail = (code, detail, provider_id = null) => {
    reasons.push({ code, provider_id, detail });
  };
  function fields(obj, required, optional, provider, label) {
    if (!isRecord(obj)) {
      fail('MISSING_REQUIRED_FIELD', label + ' must be an object.', provider);
      return false;
    }
    for (const key of required) {
      if (!Object.hasOwn(obj, key) || obj[key] == null) {
        fail('MISSING_REQUIRED_FIELD', label + '.' + key + ' is required.', provider);
      }
    }
    if (Object.keys(obj).some(k => !required.includes(k) && !optional.includes(k))) {
      fail('UNEXPECTED_FIELD', label + ' contains a field outside the disclosure policy.', provider);
    }
    return true;
  }
  function checkWindow(value, provider) {
    if (!string(value)) fail('INVALID_IDENTIFIER', 'Invalid window_id.', provider);
    else if (windowId === undefined) windowId = value;
    else if (windowId !== value) fail('WINDOW_MISMATCH', 'Windows must agree for the entire batch.', provider);
  }
  if (nowIso == null) fail('MISSING_REQUIRED_FIELD', 'nowIso is required.');
  else if (!Number.isFinite(now)) fail('INVALID_TIMESTAMP', 'Invalid nowIso.');
  if (!Array.isArray(jobs) || !jobs.length) fail('MISSING_REQUIRED_FIELD', 'Nonempty jobs array required.');
  else for (const job of jobs) {
    if (!fields(job, [], jobFields, null, 'job')) continue;
    const key = job.job_id ?? job.id;
    if (key == null) fail('MISSING_REQUIRED_FIELD', 'job.job_id is required.');
    else if (!id(key) || ('job_id' in job && job.job_id !== key) || ('id' in job && job.id !== key)) {
      fail('INVALID_IDENTIFIER', 'Invalid job identifier.');
    } else if (ids.has(key)) fail('DUPLICATE_JOB', 'Repeated job identifier.');
    else ids.add(key);
    if ('window_id' in job) checkWindow(job.window_id, null);
    if ('requirements' in job && fields(job.requirements, [], requirementFields, null, 'requirements')) {
      for (const [k, v] of Object.entries(job.requirements)) {
        if (k === 'min_vram_gb' ? !(Number.isSafeInteger(v) && v > 0) : !string(v)) {
          fail('INVALID_FIELD', 'Invalid job requirements.');
        }
      }
    }
    if (['job_name','name','label','title','description'].some(k => k in job && !string(job[k])) ||
        ['requires_nvlink','allow_pcie'].some(k => k in job && typeof job[k] !== 'boolean') ||
        ('min_vram_gb' in job && !(Number.isFinite(job.min_vram_gb) && job.min_vram_gb > 0))) {
      fail('INVALID_FIELD', 'Invalid job metadata.');
    }
  }

  if (!Array.isArray(providerSnapshots) || !providerSnapshots.length) {
    fail('MISSING_REQUIRED_FIELD', 'Nonempty providerSnapshots array required.');
  } else for (const s of providerSnapshots) {
    const p = id(s?.provider_id) ? s.provider_id : null;
    const reject = (code, detail) => fail(code, detail, p);
    if (!fields(s, required, ['expected_snapshot_version'], p, 'snapshot')) continue;
    if (!p) reject('INVALID_IDENTIFIER', 'Invalid provider_id.');
    if (!string(s.provider_name)) reject('INVALID_FIELD', 'Invalid provider_name.');
    if (s.schema_version !== SCHEMA_VERSION) reject('SCHEMA_VERSION_UNSUPPORTED', 'Unsupported snapshot schema.');
    fields(s.integrity, ['algorithm','digest'], [], p, 'integrity');
    if (!verifySnapshotIntegrity(s)) reject('DIGEST_MISMATCH', 'Snapshot checksum failed.');
    checkWindow(s.window_id, p);
    if (!version(s.snapshot_version) ||
        ('expected_snapshot_version' in s && s.snapshot_version !== s.expected_snapshot_version) ||
        (providers.has(p) && providers.get(p).snapshot_version !== s.snapshot_version)) {
      reject('SNAPSHOT_VERSION_MISMATCH', 'Unexpected or conflicting snapshot version.');
    } else if (providers.has(p) && providers.get(p).integrity?.digest !== s.integrity?.digest) {
      reject('SNAPSHOT_CONFLICT', 'One version has conflicting content.');
    }
    providers.set(p, s);
    if (s.auth_status !== 'authorized') {
      reject(s.auth_status === 'revoked' ? 'AUTH_REVOKED' : 'AUTH_DENIED', 'Authorization is not active.');
    }
    if (s.timed_out !== false) reject('PROVIDER_TIMEOUT', 'A timely response was not confirmed.');
    if (s.complete !== true) reject('INCOMPLETE_CANDIDATES', 'Provider did not confirm completeness.');
    const issued = millis(s.issued_at), expires = millis(s.expires_at);
    if (!Number.isFinite(issued) || !Number.isFinite(expires) || issued >= expires) {
      reject('INVALID_TIMESTAMP', 'Invalid snapshot validity interval.');
    }
    if (now < issued) reject('SNAPSHOT_NOT_YET_VALID', 'Not yet issued at evaluation time.');
    if (now >= expires) reject('SNAPSHOT_EXPIRED', 'Expired at evaluation time.');

    const seen = new Set();
    if (!Array.isArray(s.job_eligibility)) reject('INVALID_FIELD', 'Expected job_eligibility array.');
    else for (const row of s.job_eligibility) {
      if (!fields(row, eligibilityFields, [], p, 'eligibility')) continue;
      if (!ids.has(row.job_id)) reject('UNKNOWN_JOB', 'Unrequested eligibility row.');
      if (seen.has(row.job_id)) reject('DUPLICATE_ELIGIBILITY', 'Repeated eligibility row.');
      seen.add(row.job_id);
      const slots = row.candidate_slot_tokens;
      if (!Array.isArray(slots) || Array.from(slots).some(t => !id(t))) {
        reject('INVALID_IDENTIFIER', 'Expected opaque slot tokens without separators.');
      } else if (row.individual_green_light !== (slots.length > 0)) {
        reject('GREEN_LIGHT_MISMATCH', 'Individual approval must agree with candidate availability.');
      }
    }
    if ([...ids].some(j => !seen.has(j))) reject('INCOMPLETE_CANDIDATES', 'Missing requested job eligibility.');
  }

  // Passing an expectedVersions map also detects a completely absent provider.
  if (expectedVersions != null) {
    if (!isRecord(expectedVersions)) fail('INVALID_FIELD', 'expectedVersions must be a provider map.');
    else for (const [p, expected] of Object.entries(expectedVersions)) {
      if (!id(p)) fail('INVALID_IDENTIFIER', 'Invalid expected provider identifier.');
      else if (!providers.has(p)) fail('MISSING_PROVIDER', 'Expected provider is missing.', p);
      else if (providers.get(p).snapshot_version !== expected) {
        fail('SNAPSHOT_VERSION_MISMATCH', 'Snapshot differs from the requested version.', p);
      }
    }
  }
  const jobIds = [...ids].sort();
  const snapshots = [...providers.values()].sort((a, b) => a.provider_id < b.provider_id ? -1 : 1);
  const audit_meta = { checked_at: Number.isFinite(now) ? nowIso : null };
  if (!reasons.length) {
    const byId = new Map(jobs.map(j => [j.job_id ?? j.id, j]));
    audit_meta.jobs_digest = computeSnapshotDigest(jobIds.map(j => byId.get(j)));
    audit_meta.window_id = windowId;
    audit_meta.providers = snapshots.map(s => ({
      provider_id: s.provider_id, snapshot_version: s.snapshot_version, digest: s.integrity.digest,
    }));
  }
  return { valid: reasons.length === 0, reasons, audit_meta, jobIds, snapshots };
}
