/**
 * ENS Name Collections v1.0 (spec draft v0.2.4) — Reference Validation Layer.
 *
 * Keeps `computeSetId.mjs` pure and zero-dependency while providing:
 *   - `enumerateRule(manifest, options)`
 *   - `validateListPayloadBytes(rawBytes, expectedSha256)`
 *   - `validateManifest(manifest, options)` -> VALID | INVALID | UNVERIFIED
 *   - `validateIndex(indexDoc, options)` -> Stage A structural checks + local subsetOf states
 *   - `verifySubsetRelation(childEntries, parentEntries)` -> Stage B proper-subset check
 *
 * Production apps SHOULD inject `@adraffy/ens-normalize` with exactly one supportedUnicodeVersions entry,
 * a linear-time RE2 engine for `re2Test`, and keccak256 helpers for
 * `computeLabelhash` / `computeNamehash` when verifying derived entry hashes.
 */

import { checkManifest, checkIndex, checkEntries, parseBytes } from './validationInput.mjs';
import crypto from 'node:crypto';
import { computeSetId, hasSubsetCycle } from './computeSetId.mjs';

// Local ceilings are implementation choices, never fields in a manifest.
function limit(resource) {
  return { status: 'UNVERIFIED', code: 'RESOURCE_LIMIT_EXCEEDED', message: resource + ' exceeds local budget.' };
}

function tooLarge(bytes, options) {
  return bytes.byteLength > (options.maxBytes ?? 32 * 1024 * 1024);
}

const HEX32_RE = /^0x[0-9a-f]{64}$/;
const ALPHABET_RE = /^[a-z0-9]+$/;
const ASCII_LABEL_RE = /^[a-z0-9]+$/;

const RULE_CONSTRAINT_KEYS = new Set([
  'alphabet',
  'minLength',
  'maxLength',
  're2Pattern',
  'palindrome',
  'exclude',
]);

// A single callback cannot assert support for multiple Unicode releases.
function supports(version, options) {
  const versions = options.supportedUnicodeVersions;
  if (options.normalize !== undefined) {
    return typeof options.normalize === 'function' && Array.isArray(versions) &&
      versions.length === 1 && versions[0] === version;
  }
  // Built-in fast path covers only a restricted ASCII subset of Unicode 16.
  return version === '16.0.0' && (!versions || versions.includes(version));
}

function unsupported(version) {
  return { status: 'UNVERIFIED', code: 'UNSUPPORTED_UNICODE_VERSION',
    message: `No matching normalizer for Unicode ${version}.` };
}

// Dispatch before interpreting any version-specific fields. Never coerce versions to numbers.
function versionIssue(doc) {
  const version = isPlainObject(doc) && Object.hasOwn(doc, 'schemaVersion') && doc.schemaVersion;
  if (version === '1.0') return null;
  if (typeof version !== 'string' || !/^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/.test(version)) {
    return { status: 'INVALID', code: 'INVALID_SCHEMA_VERSION', message: 'Expected a major.minor schemaVersion string.' };
  }
  return { status: 'UNVERIFIED', code: 'UNSUPPORTED_SCHEMA_VERSION', message: 'Unsupported document version.' };
}

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function hasOnlyKeys(obj, allowed) {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) return key;
  }
  return null;
}

function hasUniqueChars(str) {
  const seen = new Set();
  for (const ch of str) {
    if (seen.has(ch)) return false;
    seen.add(ch);
  }
  return true;
}

function isValidDomainSyntax(name) {
  if (typeof name !== 'string' || name.length < 3 || name.trim() !== name) return false;
  if (/\s/.test(name)) return false;
  const labels = name.split('.');
  if (labels.length < 2) return false;
  return labels.every((lbl) => lbl.length > 0);
}

function checkScope(name, scope) {
  const labels = name.split('.');
  const tld = labels[labels.length - 1];
  const depth = labels.length - 1;
  if (!scope.tlds.includes(tld)) {
    return `TLD "${tld}" is outside scope.tlds`;
  }
  if (depth !== scope.labelDepth) {
    return `labelDepth ${depth} does not match scope.labelDepth ${scope.labelDepth}`;
  }
  return null;
}

/**
 * Default normalization checker used when no external ENSIP-15 library is injected.
 * Handles pure ASCII `[a-z0-9.]+` deterministically; rejects uppercase, misplaced underscores and whitespace;
 * returns `{ status: 'UNVERIFIED' }` for non-ASCII names unless a version-bound `normalize` function is provided.
 */
function checkNormalizedName(name, unicodeVersion, options = {}) {
  if (!isValidDomainSyntax(name)) {
    return { status: 'INVALID', code: 'INVALID_DOMAIN_SYNTAX', message: `Invalid domain syntax: ${name}` };
  }

  if (typeof options.normalize === 'function') {
    let normalized;
    try {
      normalized = options.normalize(name);
    } catch (err) {
      return { status: 'INVALID', code: 'ENSIP15_REJECTED', message: String(err?.message ?? err) };
    }
    if (normalized !== name) {
      return {
        status: 'INVALID',
        code: 'UNNORMALIZED_NAME',
        message: `Entry "${name}" is not normalized (expected "${normalized}").`,
      };
    }
    return { status: 'VALID' };
  }

  // Fallback without external ENSIP-15 library: strictly accept lowercase ASCII [a-z0-9] labels only.
  const labels = name.split('.');
  if (labels.every((lbl) => ASCII_LABEL_RE.test(lbl))) {
    return { status: 'VALID' };
  }

  // Clearly invalid ASCII examples (uppercase or misplaced underscores)
  if (/^[ -~]+$/.test(name) && /[A-Z]|[a-z0-9]_/.test(name)) {
    return {
      status: 'INVALID',
      code: 'UNNORMALIZED_NAME',
      message: `Entry "${name}" fails strict normalization (contains uppercase or a misplaced underscore).`,
    };
  }

  return {
    status: 'UNVERIFIED',
    code: 'ENSIP15_NORMALIZER_REQUIRED',
    message: `Entry "${name}" requires an ENSIP-15 normalizer for Unicode ${unicodeVersion}.`,
  };
}

/**
 * Authoring-time helper: normalize and deduplicate raw candidate names before publishing.
 * NOT used during published manifest validation (which rejects unnormalized names).
 */
export function normalizeEntriesForAuthoring(rawNames, normalize) {
  if (typeof normalize !== 'function') {
    throw new Error('normalize function is required for authoring-time normalization.');
  }
  const seen = new Set();
  for (const raw of rawNames) {
    const clean = normalize(raw.trim());
    seen.add(clean);
  }
  return Array.from(seen);
}

/**
 * Validate raw bytes of an external `entriesUri` JSON array payload.
 * Rejects UTF-8 BOM, computes raw-byte SHA-256 BEFORE parsing, and ensures non-empty array.
 */
export function validateListPayloadBytes(rawBytes, expectedSha256, options = {}) {
  const buf = Buffer.isBuffer(rawBytes) ? rawBytes : Buffer.from(rawBytes);

  if (tooLarge(buf, options)) return limit('External list');
  if (!HEX32_RE.test(expectedSha256)) {
    return { status: 'INVALID', code: 'INVALID_SHA256_FORMAT', message: 'entriesSha256 must be 0x + 64 lowercase hex chars.' };
  }

  const actualSha256 = '0x' + crypto.createHash('sha256').update(buf).digest('hex');
  if (actualSha256 !== expectedSha256) {
    return {
      status: 'INVALID',
      code: 'ENTRIES_SHA256_MISMATCH',
      message: `Expected entriesSha256 ${expectedSha256}, got ${actualSha256}.`,
    };
  }

  // Reject UTF-8 BOM (EF BB BF)
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return { status: 'INVALID', code: 'UTF8_BOM_FORBIDDEN', message: 'External list payload MUST NOT contain a UTF-8 BOM.' };
  }

  let parsed;
  try {
    parsed = parseBytes(buf);
  } catch (error) {
    return { status: 'INVALID', code: error instanceof TypeError ? 'INVALID_UTF8' : 'INVALID_JSON', message: error.message };
  }
  if (Array.isArray(parsed) && parsed.length > (options.maxEntries ?? 2_000_000)) return limit('List length');
  if (!checkEntries(parsed)) {
    return { status: 'INVALID', code: 'INVALID_ENTRIES_ARRAY', message: 'External items must satisfy the inline entries schema.' };
  }
  return { status: 'VALID', entries: parsed, entriesSha256: actualSha256 };
}

function validateScopeAndNormalization(manifest, options = {}) {
  if (!supports(manifest.normalization.unicode, options)) return unsupported(manifest.normalization.unicode);
  const tldSet = new Set();
  for (const tld of manifest.scope.tlds) {
    if (typeof tld !== 'string' || tld.length === 0 || tld.trim() !== tld || tld.includes('.') || tldSet.has(tld)) {
      return { status: 'INVALID', code: 'INVALID_TLDS', message: `Invalid or duplicate TLD: ${JSON.stringify(tld)}` };
    }
    if (typeof options.normalize === 'function') {
      let normTld;
      try {
        normTld = options.normalize(tld);
      } catch (err) {
        return { status: 'INVALID', code: 'INVALID_TLDS', message: `TLD "${tld}" failed ENSIP-15 normalization.` };
      }
      if (normTld !== tld) {
        return { status: 'INVALID', code: 'UNNORMALIZED_TLD', message: `TLD "${tld}" is not normalized (expected "${normTld}").` };
      }
    } else if (!ASCII_LABEL_RE.test(tld)) {
      if (/^[ -~]+$/.test(tld) && /[A-Z]|[a-z0-9]_/.test(tld)) {
        return { status: 'INVALID', code: 'UNNORMALIZED_TLD', message: `TLD "${tld}" must be normalized lowercase.` };
      }
      return {
        status: 'UNVERIFIED',
        code: 'ENSIP15_NORMALIZER_REQUIRED',
        message: `TLD "${tld}" requires an ENSIP-15 normalizer.`,
      };
    }
    tldSet.add(tld);
  }
  return { status: 'VALID' };
}

/**
 * Deterministically enumerate a v1.0 rule-mode collection following the exact pipeline in x.md §4.
 *
 * @param {object} manifest
 * @param {{
 *   maxCandidates?: number,
 *   re2Test?: (pattern: string, label: string) => boolean,
 *   normalize?: (name: string) => string,
 *   supportedUnicodeVersions?: string[]
 * }} [options]
 */
export function enumerateRule(manifest, options = {}) {
  const problem = versionIssue(manifest);
  if (problem) return problem;
  const maxCandidates = options.maxCandidates ?? 2_000_000;
  const { scope, normalization, definition } = manifest;

  if (!supports(normalization.unicode, options)) return unsupported(normalization.unicode);

  if (scope.labelDepth !== 1) {
    return {
      status: 'INVALID',
      code: 'RULE_LABEL_DEPTH_UNSUPPORTED',
      message: 'Rule mode v1.0 requires scope.labelDepth === 1.',
    };
  }

  const lc = definition.labelConstraints;
  if (!isPlainObject(lc)) {
    return { status: 'INVALID', code: 'INVALID_LABEL_CONSTRAINTS', message: 'labelConstraints must be an object.' };
  }
  const extraKey = hasOnlyKeys(lc, RULE_CONSTRAINT_KEYS);
  if (extraKey) {
    return { status: 'INVALID', code: 'UNKNOWN_PROPERTY', message: `Unknown labelConstraints property: ${extraKey}` };
  }

  const { alphabet, minLength, maxLength, re2Pattern, palindrome, exclude } = lc;
  if (typeof alphabet !== 'string' || !ALPHABET_RE.test(alphabet) || alphabet.length < 1 || alphabet.length > 36) {
    return { status: 'INVALID', code: 'INVALID_ALPHABET', message: 'alphabet must match ^[a-z0-9]{1,36}$.' };
  }
  if (!hasUniqueChars(alphabet)) {
    return { status: 'INVALID', code: 'DUPLICATE_ALPHABET_CHAR', message: 'alphabet MUST NOT contain duplicate characters.' };
  }
  if (!Number.isInteger(minLength) || minLength < 1 || !Number.isInteger(maxLength) || maxLength < 1) {
    return { status: 'INVALID', code: 'INVALID_LENGTH_BOUNDS', message: 'minLength and maxLength must be positive integers.' };
  }
  if (minLength > maxLength) {
    return { status: 'INVALID', code: 'INVALID_LENGTH_BOUNDS', message: 'minLength must be <= maxLength.' };
  }
  if (palindrome !== undefined && typeof palindrome !== 'boolean') {
    return { status: 'INVALID', code: 'INVALID_PALINDROME_FLAG', message: 'palindrome must be a boolean.' };
  }

  if (re2Pattern !== undefined) {
    if (typeof re2Pattern !== 'string' || [...re2Pattern].length > 256) {
      return { status: 'INVALID', code: 'INVALID_RE2_PATTERN', message: 're2Pattern must be a string (<= 256 chars).' };
    }
    // Forbid inline mode flags such as (?i), (?m), (?s), (?U), (?-i:...)
    if (/\(\?[imsU-]+(?::|\))/.test(re2Pattern)) {
      return {
        status: 'INVALID',
        code: 'RE2_INLINE_FLAGS_FORBIDDEN',
        message: 're2Pattern MUST NOT contain inline mode flags (e.g., (?i), (?m), (?s)).',
      };
    }
    if (typeof options.re2Test !== 'function') {
      return {
        status: 'UNVERIFIED',
        code: 'RE2_ENGINE_REQUIRED',
        message: 'A linear-time RE2 engine must be injected to verify re2Pattern safely.',
      };
    }
  }

  // Stop before computing a huge power or recursing on a single-letter alphabet.
  if (maxLength > Math.min(options.maxLabelLength ?? 256, 1024)) return limit('Label length');
  let candidates = 0;
  let width = scope.tlds.length;
  for (let len = 1; len <= maxLength; len++) {
    width *= alphabet.length;
    if (width > maxCandidates) return limit('Candidate space');
    if (len >= minLength) candidates += width;
    if (candidates > maxCandidates) return limit('Candidate space');
  }

  // Validate exclude list up front
  const excludeSet = new Set();
  if (exclude !== undefined) {
    if (!Array.isArray(exclude)) {
      return { status: 'INVALID', code: 'INVALID_EXCLUDE', message: 'exclude must be an array of normalized names.' };
    }
    for (const ex of exclude) {
      if (excludeSet.has(ex)) {
        return { status: 'INVALID', code: 'DUPLICATE_EXCLUDE', message: `Duplicate exclude entry: ${ex}` };
      }
      const normRes = checkNormalizedName(ex, normalization.unicode, options);
      if (normRes.status !== 'VALID') return normRes;
      const scopeErr = checkScope(ex, scope);
      if (scopeErr) {
        return { status: 'INVALID', code: 'EXCLUDE_OUT_OF_SCOPE', message: `exclude entry "${ex}": ${scopeErr}` };
      }
      excludeSet.add(ex);
    }
  }

  // Step 3–5: Enumerate labels, filter palindrome & full-label re2Pattern
  const chars = Array.from(alphabet);
  const labels = [];

  function generate(prefix, remaining) {
    if (remaining === 0) {
      if (palindrome === true) {
        let rev = '';
        for (let i = prefix.length - 1; i >= 0; i -= 1) rev += prefix[i];
        if (prefix !== rev) return;
      }
      if (re2Pattern !== undefined) {
        let matched = false;
        try {
          // Enforce full-label anchoring internally so callers cannot accidentally perform substring matches
          matched = Boolean(options.re2Test(`^(?:${re2Pattern})$`, prefix));
        } catch (err) {
          throw new Error(`INVALID_RE2_EXECUTION:${String(err?.message ?? err)}`);
        }
        if (!matched) return;
      }
      labels.push(prefix);
      return;
    }
    for (const ch of chars) {
      generate(prefix + ch, remaining - 1);
    }
  }

  try {
    for (let len = minLength; len <= maxLength; len += 1) {
      generate('', len);
    }
  } catch (err) {
    return { status: 'INVALID', code: 'INVALID_RE2_PATTERN', message: String(err?.message ?? err) };
  }

  // Step 6–8: Combine with TLDs, verify normalization, subtract exclude
  const finalEntries = [];
  for (const label of labels) {
    for (const tld of scope.tlds) {
      const fullName = `${label}.${tld}`;
      const normRes = checkNormalizedName(fullName, normalization.unicode, options);
      if (normRes.status !== 'VALID') return normRes;
      if (!excludeSet.has(fullName)) {
        finalEntries.push(fullName);
      }
    }
  }

  // Step 9: Non-empty result
  if (finalEntries.length === 0) {
    return { status: 'INVALID', code: 'EMPTY_COLLECTION', message: 'Rule enumeration produced zero entries.' };
  }

  return { status: 'VALID', entries: finalEntries };
}

/**
 * Full validation for a published Single Collection Manifest v1.0.
 */
export function validateManifest(manifest, options = {}) {
  const problem = versionIssue(manifest);
  if (problem) return problem;
  const items = manifest?.definition?.entries;
  if (Array.isArray(items) && items.length > (options.maxEntries ?? 2_000_000)) return limit('List length');
  if (!checkManifest(manifest)) {
    // Keep the published vector diagnostics for conflicting sources and rule depth.
    const d = manifest?.definition;
    const otherBranch = d?.type === 'list' ? '/definition/oneOf/0/' : '/definition/oneOf/1/';
    const issue = checkManifest.errors.find(e => !e.schemaPath.includes(otherBranch)) ?? checkManifest.errors[0];
    let code = 'SCHEMA_VIOLATION';
    if (d?.type === 'list' && 'entries' in d && ('entriesUri' in d || 'entriesSha256' in d)) {
      code = 'DEFINITION_SOURCE_NOT_EXCLUSIVE';
    } else if (d?.type === 'rule' && manifest.scope?.labelDepth !== 1) {
      code = 'RULE_LABEL_DEPTH_UNSUPPORTED';
    } else if (issue.keyword === 'additionalProperties') {
      code = 'UNKNOWN_PROPERTY';
    }
    return { status: 'INVALID', code, message: issue.instancePath + ' ' + issue.message };
  }
  if (manifest.supersededBy === manifest.setId) {
    return { status: 'INVALID', code: 'SELF_SUPERSEDED', message: 'supersededBy MUST NOT equal the manifest setId.' };
  }

  const snRes = validateScopeAndNormalization(manifest, options);
  if (snRes.status !== 'VALID') return snRes;

  const def = manifest.definition;
  if (options.inlineOnly && (def.type !== 'list' || !def.entries || def.entries.some(e => typeof e !== 'string'))) {
    return { status: 'UNVERIFIED', code: 'INLINE_STRINGS_REQUIRED', message: 'Reader supports inline string lists only.' };
  }

  let candidateEntries;

  if (def.type === 'rule') {
    const enumRes = enumerateRule(manifest, options);
    if (enumRes.status !== 'VALID') return enumRes;
    candidateEntries = enumRes.entries;
  } else {
    let rawItems;
    if (Object.hasOwn(def, 'entries')) {
      rawItems = def.entries;
    } else {
      if (!options.externalPayloads || !Object.hasOwn(options.externalPayloads, def.entriesUri)) {
        return {
          status: 'UNVERIFIED',
          code: 'EXTERNAL_PAYLOAD_UNAVAILABLE',
          message: `Cannot fetch external entriesUri: ${def.entriesUri}`,
        };
      }
      const payloadRes = validateListPayloadBytes(options.externalPayloads[def.entriesUri], def.entriesSha256, options);
      if (payloadRes.status !== 'VALID') return payloadRes;
      rawItems = payloadRes.entries;
    }

    candidateEntries = [];
    for (const item of rawItems) {
      const { name, labelhash, namehash } = typeof item === 'string' ? { name: item } : item;

      const normRes = checkNormalizedName(name, manifest.normalization.unicode, options);
      if (normRes.status !== 'VALID') return normRes;

      const scopeErr = checkScope(name, manifest.scope);
      if (scopeErr) {
        return { status: 'INVALID', code: 'OUT_OF_SCOPE', message: `Entry "${name}": ${scopeErr}` };
      }

      if (labelhash !== undefined) {
        if (!HEX32_RE.test(labelhash)) {
          return { status: 'INVALID', code: 'INVALID_LABELHASH', message: `Invalid labelhash format for ${name}` };
        }
        if (typeof options.computeLabelhash !== 'function') {
          return { status: 'UNVERIFIED', code: 'KECCAK_REQUIRED', message: 'computeLabelhash is required to verify entry labelhash.' };
        }
        const expected = options.computeLabelhash(name.split('.')[0]);
        if (labelhash !== expected) {
          return { status: 'INVALID', code: 'SSOT_LABELHASH_MISMATCH', message: `labelhash mismatch for ${name}` };
        }
      }

      if (namehash !== undefined) {
        if (!HEX32_RE.test(namehash)) {
          return { status: 'INVALID', code: 'INVALID_NAMEHASH', message: `Invalid namehash format for ${name}` };
        }
        if (typeof options.computeNamehash !== 'function') {
          return { status: 'UNVERIFIED', code: 'KECCAK_REQUIRED', message: 'computeNamehash is required to verify entry namehash.' };
        }
        const expected = options.computeNamehash(name);
        if (namehash !== expected) {
          return { status: 'INVALID', code: 'SSOT_NAMEHASH_MISMATCH', message: `namehash mismatch for ${name}` };
        }
      }

      candidateEntries.push(name);
    }
  }

  const computed = computeSetId(candidateEntries);
  if (computed.count !== manifest.count) {
    return {
      status: 'INVALID',
      code: 'COUNT_MISMATCH',
      message: `Expected count ${manifest.count}, got ${computed.count}.`,
    };
  }
  if (computed.setId !== manifest.setId) {
    return {
      status: 'INVALID',
      code: 'SET_ID_MISMATCH',
      message: `Expected setId ${manifest.setId}, got ${computed.setId}.`,
    };
  }

  return {
    status: 'VALID',
    setId: computed.setId,
    count: computed.count,
    entries: Array.from(new Set(candidateEntries)).sort((a, b) => Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'))),
  };
}

/**
 * Stage B: Verify an actual proper-subset relation (child ⊂ parent, count(child) < count(parent)).
 */
export function verifySubsetRelation(childEntries, parentEntries) {
  const childSet = new Set(childEntries);
  const parentSet = new Set(parentEntries);
  if (childSet.size >= parentSet.size) {
    return { status: 'INVALID', code: 'NOT_PROPER_SUBSET', message: 'Proper subset requires count(child) < count(parent).' };
  }
  for (const name of childSet) {
    if (!parentSet.has(name)) {
      return { status: 'INVALID', code: 'SUBSET_MEMBER_MISSING', message: `Entry "${name}" is not present in parent set.` };
    }
  }
  return { status: 'VERIFIED' };
}

// Byte entry points preserve information lost by ordinary JSON.parse.
function decode(bytes, options) {
  if (tooLarge(bytes, options)) return limit('Document');
  try {
    return { value: parseBytes(bytes) };
  } catch (error) {
    return { status: 'INVALID', code: 'INVALID_JSON', message: error.message };
  }
}

export function validateManifestBytes(bytes, options = {}) {
  const parsed = decode(bytes, options);
  return parsed.status ? parsed : validateManifest(parsed.value, options);
}

// Publisher helper. Never export a partial result or carry over byte-level pins.
export function exportInlineList(bytes, options = {}) {
  const parsed = decode(bytes, options);
  if (parsed.status) return parsed;
  const input = validateManifest(parsed.value, options);
  if (input.status !== 'VALID') return input;

  const manifest = { ...parsed.value, definition: { type: 'list', entries: input.entries } };
  const output = Buffer.from(JSON.stringify(manifest));
  const checked = validateManifestBytes(output, { ...options, inlineOnly: true });
  if (checked.status !== 'VALID') return checked;
  if (checked.setId !== input.setId || checked.count !== input.count ||
      checked.entries.some((name, i) => name !== input.entries[i])) {
    return { status: 'INVALID', code: 'MEMBERSHIP_CHANGED', message: 'Export changed the member set.' };
  }
  return { status: 'VALID', manifest, bytes: output };
}

export function validateIndexBytes(bytes, options = {}) {
  const parsed = decode(bytes, options);
  return parsed.status
    ? { ...parsed, errors: [parsed.message], warnings: [], subsetStatuses: {} }
    : validateIndex(parsed.value, options);
}

function resolveSummary(col, options) {
  const payloads = options.manifestPayloads ?? {};
  if (!Object.hasOwn(payloads, col.manifestUri) || payloads[col.manifestUri] == null) {
    return { status: 'UNVERIFIED', code: 'MANIFEST_UNAVAILABLE' };
  }
  const bytes = payloads[col.manifestUri];
  if (!(bytes instanceof Uint8Array)) return { status: 'UNVERIFIED', code: 'RAW_BYTES_REQUIRED' };
  if (tooLarge(bytes, options)) return limit('Manifest');
  if (col.manifestSha256 && col.manifestSha256 !== '0x' + crypto.createHash('sha256').update(bytes).digest('hex')) {
    return { status: 'INVALID', code: 'MANIFEST_SHA256_MISMATCH' };
  }
  const parsed = decode(bytes, options);
  if (parsed.status) return parsed;
  const doc = parsed.value;
  const result = validateManifest(doc, options);
  if (result.status !== 'VALID') return result;
  if (result.setId !== col.setId || result.count !== col.count || doc.definition.type !== col.type) {
    return { status: 'INVALID', code: 'SUMMARY_MISMATCH' };
  }
  return result;
}

/**
 * Stage A: Validate a Multi-Collection Index and compute local `subsetOf` statuses.
 * Missing parent setIds in lightweight/cross-referencing indexes degrade to `UNAVAILABLE`
 * rather than rejecting the index or child collection.
 */
export function validateIndex(indexDoc, options = {}) {
  const problem = versionIssue(indexDoc);
  if (problem) {
    const errors = problem.status === 'INVALID' ? [problem.message] : [];
    return { ...problem, errors, warnings: [], subsetStatuses: {}, manifestStatuses: {} };
  }
  if (Array.isArray(indexDoc?.collections) && indexDoc.collections.length > (options.maxCollections ?? 1000)) {
    return { ...limit('Index size'), errors: [], warnings: [], subsetStatuses: {} };
  }
  if (!checkIndex(indexDoc)) {
    const issue = checkIndex.errors[0];
    return { status: 'INVALID', errors: [issue.instancePath + ' ' + issue.message], warnings: [], subsetStatuses: {} };
  }

  const errors = [];
  const warnings = [];
  const bySetId = new Map();
  const subsetStatuses = {};

  for (const col of indexDoc.collections) {
    if (bySetId.has(col.setId)) {
      errors.push(`Duplicate setId within single index: ${col.setId}`);
      continue;
    }
    bySetId.set(col.setId, col);
  }

  if (errors.length > 0) {
    return { status: 'INVALID', errors, warnings, subsetStatuses };
  }

  // Detect cycles across the graph (supports merged multi-index input too)
  const cycleFound = hasSubsetCycle(indexDoc.collections);
  if (cycleFound) {
    warnings.push('Cyclic subsetOf reference detected.');
  }

  // Helper to detect whether an edge start -> target lies on any directed cycle
  function canReach(start, target) {
    const visited = new Set();
    const stack = [start];
    while (stack.length > 0) {
      const node = stack.pop();
      if (node === target) return true;
      if (visited.has(node)) continue;
      visited.add(node);
      const entry = bySetId.get(node);
      for (const next of entry?.subsetOf ?? []) {
        if (!visited.has(next)) stack.push(next);
      }
    }
    return false;
  }

  // Index validity covers the catalog only. Bind each source independently.
  const manifestStatuses = {};
  const verifySubsets = options.verifySubsets !== false;
  const verified = new Map();
  for (const col of indexDoc.collections) {
    const result = resolveSummary(col, options);
    manifestStatuses[col.setId] = { status: result.status, code: result.code };
    if (verifySubsets && result.status === 'VALID') verified.set(col.setId, result.entries);
    else if (result.status === 'INVALID') warnings.push(`${col.manifestUri}: ${result.code}`);
  }
  for (const col of indexDoc.collections) {
    for (const parentId of col.subsetOf ?? []) {
      const key = `${col.setId}->${parentId}`;
      if (!HEX32_RE.test(parentId) || parentId === col.setId) {
        subsetStatuses[key] = 'INVALID';
        warnings.push(`Invalid self/malformed subsetOf relation ${key}`);
        continue;
      }
      if (cycleFound && canReach(parentId, col.setId)) {
        subsetStatuses[key] = 'INVALID';
        continue;
      }
      const parent = bySetId.get(parentId);
      if (!parent) {
        subsetStatuses[key] = 'UNAVAILABLE';
        warnings.push(`Parent setId ${parentId} is not present in this index (UNAVAILABLE).`);
        continue;
      }
      if (col.count >= parent.count) {
        subsetStatuses[key] = 'INVALID';
        warnings.push(`Non-proper subsetOf relation ${key}: count(${col.count}) >= count(${parent.count}).`);
        continue;
      }
      if (verified.has(col.setId) && verified.has(parentId)) {
        const res = verifySubsetRelation(verified.get(col.setId), verified.get(parentId));
        subsetStatuses[key] = res.status;
        if (res.status === 'INVALID') warnings.push(res.message);
      } else {
        subsetStatuses[key] = verifySubsets && options.manifestPayloads ? 'UNAVAILABLE' : 'DECLARED';
      }
    }
  }

  return {
    status: 'VALID',
    errors,
    warnings,
    subsetStatuses,
    manifestStatuses,
    hasCycle: cycleFound,
  };
}
