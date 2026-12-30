/**
 * ENS Name Collections v1.0 (spec draft v0.2.3) — Reference Validation Layer.
 *
 * Keeps `computeSetId.mjs` pure and zero-dependency while providing:
 *   - `enumerateRule(manifest, options)`
 *   - `validateListPayloadBytes(rawBytes, expectedSha256)`
 *   - `validateManifest(manifest, options)` -> VALID | INVALID | UNVERIFIED
 *   - `validateIndex(indexDoc, options)` -> Stage A structural checks + local subsetOf states
 *   - `verifySubsetRelation(childEntries, parentEntries)` -> Stage B proper-subset check
 *
 * Production apps SHOULD inject `@adraffy/ens-normalize` for `normalize`,
 * a linear-time RE2 engine for `re2Test`, and keccak256 helpers for
 * `computeLabelhash` / `computeNamehash` when verifying derived entry hashes.
 */

import crypto from 'node:crypto';
import { computeSetId, hasSubsetCycle } from './computeSetId.mjs';

const HEX32_RE = /^0x[0-9a-f]{64}$/;
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SEMVER_RE = /^[0-9]+\.[0-9]+\.[0-9]+$/;
const ALPHABET_RE = /^[a-z0-9]+$/;
const ASCII_LABEL_RE = /^[a-z0-9]+$/;

const MANIFEST_ALLOWED_KEYS = new Set([
  'schemaVersion',
  'setId',
  'name',
  'slug',
  'description',
  'count',
  'normalization',
  'scope',
  'definition',
  'source',
  'license',
  'publisher',
  'icon',
  'homepage',
  'updatedAt',
  'deprecated',
  'supersededBy',
]);

const RULE_CONSTRAINT_KEYS = new Set([
  'alphabet',
  'minLength',
  'maxLength',
  're2Pattern',
  'palindrome',
  'exclude',
]);

const INDEX_ALLOWED_KEYS = new Set([
  'schemaVersion',
  'name',
  'publisher',
  'updatedAt',
  'collections',
]);

const INDEX_ITEM_KEYS = new Set([
  'setId',
  'name',
  'slug',
  'type',
  'count',
  'manifestUri',
  'manifestSha256',
  'tags',
  'subsetOf',
]);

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
 * Handles pure ASCII `[a-z0-9.]+` deterministically; rejects uppercase/underscore/whitespace;
 * returns `{ status: 'UNVERIFIED' }` for non-ASCII names unless an `ensNormalize` function is provided.
 */
function checkNormalizedName(name, unicodeVersion, options = {}) {
  if (!isValidDomainSyntax(name)) {
    return { status: 'INVALID', code: 'INVALID_DOMAIN_SYNTAX', message: `Invalid domain syntax: ${name}` };
  }

  if (options.supportedUnicodeVersions && !options.supportedUnicodeVersions.includes(unicodeVersion)) {
    return {
      status: 'UNVERIFIED',
      code: 'UNSUPPORTED_UNICODE_VERSION',
      message: `Unsupported Unicode version: ${unicodeVersion}`,
    };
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

  // Clearly invalid ASCII examples (uppercase, underscore, hyphen edge cases)
  if (/^[ -~]+$/.test(name) && /[A-Z_]/.test(name)) {
    return {
      status: 'INVALID',
      code: 'UNNORMALIZED_NAME',
      message: `Entry "${name}" fails strict normalization (contains uppercase or underscore).`,
    };
  }

  return {
    status: 'UNVERIFIED',
    code: 'ENSIP15_NORMALIZER_REQUIRED',
    message: `Non-ASCII entry "${name}" requires an ENSIP-15 normalizer for Unicode ${unicodeVersion}.`,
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
export function validateListPayloadBytes(rawBytes, expectedSha256) {
  const buf = Buffer.isBuffer(rawBytes) ? rawBytes : Buffer.from(rawBytes);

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

  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    return { status: 'INVALID', code: 'INVALID_UTF8', message: 'External list payload is not valid UTF-8.' };
  }

  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { status: 'INVALID', code: 'INVALID_JSON', message: 'External list payload is not valid JSON.' };
  }

  if (!Array.isArray(parsed) || parsed.length === 0) {
    return { status: 'INVALID', code: 'INVALID_ENTRIES_ARRAY', message: 'External list payload MUST be a non-empty JSON array.' };
  }

  return { status: 'VALID', entries: parsed, entriesSha256: actualSha256 };
}

function validateScopeAndNormalization(manifest, options = {}) {
  if (!isPlainObject(manifest.normalization)) {
    return { status: 'INVALID', code: 'INVALID_NORMALIZATION', message: 'normalization must be an object.' };
  }
  const extraNorm = hasOnlyKeys(manifest.normalization, new Set(['standard', 'unicode']));
  if (extraNorm) {
    return { status: 'INVALID', code: 'UNKNOWN_PROPERTY', message: `Unknown normalization property: ${extraNorm}` };
  }
  if (manifest.normalization.standard !== 'ensip-15') {
    return { status: 'INVALID', code: 'INVALID_NORMALIZATION_STANDARD', message: 'normalization.standard must be "ensip-15".' };
  }
  if (typeof manifest.normalization.unicode !== 'string' || !SEMVER_RE.test(manifest.normalization.unicode)) {
    return { status: 'INVALID', code: 'INVALID_UNICODE_VERSION', message: 'normalization.unicode must be semver.' };
  }

  if (!isPlainObject(manifest.scope)) {
    return { status: 'INVALID', code: 'INVALID_SCOPE', message: 'scope must be an object.' };
  }
  const extraScope = hasOnlyKeys(manifest.scope, new Set(['tlds', 'labelDepth']));
  if (extraScope) {
    return { status: 'INVALID', code: 'UNKNOWN_PROPERTY', message: `Unknown scope property: ${extraScope}` };
  }
  if (!Array.isArray(manifest.scope.tlds) || manifest.scope.tlds.length === 0) {
    return { status: 'INVALID', code: 'INVALID_TLDS', message: 'scope.tlds must be a non-empty array.' };
  }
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
      if (/^[ -~]+$/.test(tld) && /[A-Z_]/.test(tld)) {
        return { status: 'INVALID', code: 'UNNORMALIZED_TLD', message: `TLD "${tld}" must be normalized lowercase.` };
      }
      return {
        status: 'UNVERIFIED',
        code: 'ENSIP15_NORMALIZER_REQUIRED',
        message: `Non-ASCII TLD "${tld}" requires an ENSIP-15 normalizer.`,
      };
    }
    tldSet.add(tld);
  }
  const depth = manifest.scope.labelDepth;
  if (!Number.isInteger(depth) || depth < 1 || depth > 8) {
    return { status: 'INVALID', code: 'INVALID_LABEL_DEPTH', message: 'scope.labelDepth must be an integer 1..8.' };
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
  const maxCandidates = options.maxCandidates ?? 2_000_000;
  const { scope, normalization, definition } = manifest;

  if (options.supportedUnicodeVersions && !options.supportedUnicodeVersions.includes(normalization.unicode)) {
    return {
      status: 'UNVERIFIED',
      code: 'UNSUPPORTED_UNICODE_VERSION',
      message: `Unsupported Unicode version: ${normalization.unicode}`,
    };
  }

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
    if (typeof re2Pattern !== 'string' || re2Pattern.length > 256) {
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

  // Step 2: Estimate theoretical candidate space before enumerating
  let totalLabels = 0n;
  const base = BigInt(alphabet.length);
  for (let len = minLength; len <= maxLength; len += 1) {
    totalLabels += base ** BigInt(len);
  }
  const totalCandidates = totalLabels * BigInt(scope.tlds.length);
  if (totalCandidates > BigInt(maxCandidates)) {
    return {
      status: 'UNVERIFIED',
      code: 'RESOURCE_LIMIT_EXCEEDED',
      message: `Candidate space ${totalCandidates.toString()} exceeds local maxCandidates (${maxCandidates}).`,
    };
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
  if (!isPlainObject(manifest)) {
    return { status: 'INVALID', code: 'INVALID_MANIFEST', message: 'Manifest must be a JSON object.' };
  }

  const extraKey = hasOnlyKeys(manifest, MANIFEST_ALLOWED_KEYS);
  if (extraKey) {
    return { status: 'INVALID', code: 'UNKNOWN_PROPERTY', message: `Unknown manifest property: ${extraKey}` };
  }

  for (const req of ['schemaVersion', 'setId', 'name', 'count', 'normalization', 'scope', 'definition']) {
    if (!Object.hasOwn(manifest, req)) {
      return { status: 'INVALID', code: 'MISSING_REQUIRED_FIELD', message: `Missing required field: ${req}` };
    }
  }

  if (manifest.schemaVersion !== '1.0') {
    return { status: 'INVALID', code: 'UNSUPPORTED_SCHEMA_VERSION', message: 'schemaVersion must be "1.0".' };
  }
  if (typeof manifest.setId !== 'string' || !HEX32_RE.test(manifest.setId)) {
    return { status: 'INVALID', code: 'INVALID_SET_ID_FORMAT', message: 'setId must match ^0x[0-9a-f]{64}$.' };
  }
  if (typeof manifest.name !== 'string' || manifest.name.length < 1 || manifest.name.length > 128) {
    return { status: 'INVALID', code: 'INVALID_NAME', message: 'name must be 1..128 chars.' };
  }
  if (manifest.slug !== undefined && (typeof manifest.slug !== 'string' || !SLUG_RE.test(manifest.slug))) {
    return { status: 'INVALID', code: 'INVALID_SLUG', message: 'slug must be lowercase hyphenated ASCII.' };
  }
  if (!Number.isInteger(manifest.count) || manifest.count < 1) {
    return { status: 'INVALID', code: 'INVALID_COUNT', message: 'count must be a positive integer.' };
  }
  if (manifest.supersededBy !== undefined) {
    if (!HEX32_RE.test(manifest.supersededBy)) {
      return { status: 'INVALID', code: 'INVALID_SUPERSEDED_BY', message: 'supersededBy must be a valid setId.' };
    }
    if (manifest.supersededBy === manifest.setId) {
      return { status: 'INVALID', code: 'SELF_SUPERSEDED', message: 'supersededBy MUST NOT equal the manifest setId.' };
    }
  }

  const snRes = validateScopeAndNormalization(manifest, options);
  if (snRes.status !== 'VALID') return snRes;

  const def = manifest.definition;
  if (!isPlainObject(def) || (def.type !== 'rule' && def.type !== 'list')) {
    return { status: 'INVALID', code: 'INVALID_DEFINITION', message: 'definition.type must be "rule" or "list".' };
  }

  let candidateEntries;

  if (def.type === 'rule') {
    const extraDef = hasOnlyKeys(def, new Set(['type', 'labelConstraints']));
    if (extraDef) {
      return { status: 'INVALID', code: 'UNKNOWN_PROPERTY', message: `Unknown rule definition property: ${extraDef}` };
    }
    const enumRes = enumerateRule(manifest, options);
    if (enumRes.status !== 'VALID') return enumRes;
    candidateEntries = enumRes.entries;
  } else {
    const extraDef = hasOnlyKeys(def, new Set(['type', 'entries', 'entriesUri', 'entriesSha256']));
    if (extraDef) {
      return { status: 'INVALID', code: 'UNKNOWN_PROPERTY', message: `Unknown list definition property: ${extraDef}` };
    }

    const hasInline = Object.prototype.hasOwnProperty.call(def, 'entries');
    const hasUri = Object.prototype.hasOwnProperty.call(def, 'entriesUri');
    const hasSha = Object.prototype.hasOwnProperty.call(def, 'entriesSha256');

    if (hasInline && (hasUri || hasSha)) {
      return {
        status: 'INVALID',
        code: 'DEFINITION_SOURCE_NOT_EXCLUSIVE',
        message: 'List definition MUST provide either inline entries OR entriesUri+entriesSha256, never both.',
      };
    }
    if (!hasInline && !(hasUri && hasSha)) {
      return {
        status: 'INVALID',
        code: 'MISSING_LIST_SOURCE',
        message: 'List definition requires either entries OR both entriesUri and entriesSha256.',
      };
    }

    let rawItems;
    if (hasInline) {
      rawItems = def.entries;
      if (!Array.isArray(rawItems) || rawItems.length === 0) {
        return { status: 'INVALID', code: 'INVALID_ENTRIES_ARRAY', message: 'entries must be a non-empty array.' };
      }
    } else {
      if (typeof def.entriesUri !== 'string' || def.entriesUri.length === 0 || !HEX32_RE.test(def.entriesSha256)) {
        return { status: 'INVALID', code: 'INVALID_ENTRIES_URI', message: 'entriesUri and valid entriesSha256 are required.' };
      }
      if (!options.externalPayloads || !Object.hasOwn(options.externalPayloads, def.entriesUri)) {
        return {
          status: 'UNVERIFIED',
          code: 'EXTERNAL_PAYLOAD_UNAVAILABLE',
          message: `Cannot fetch external entriesUri: ${def.entriesUri}`,
        };
      }
      const payloadRes = validateListPayloadBytes(options.externalPayloads[def.entriesUri], def.entriesSha256);
      if (payloadRes.status !== 'VALID') return payloadRes;
      rawItems = payloadRes.entries;
    }

    candidateEntries = [];
    for (const item of rawItems) {
      let name;
      let labelhash;
      let namehash;
      if (typeof item === 'string') {
        name = item;
      } else if (isPlainObject(item)) {
        const extraItem = hasOnlyKeys(item, new Set(['name', 'labelhash', 'namehash']));
        if (extraItem) {
          return { status: 'INVALID', code: 'UNKNOWN_PROPERTY', message: `Unknown entry property: ${extraItem}` };
        }
        name = item.name;
        labelhash = item.labelhash;
        namehash = item.namehash;
      } else {
        return { status: 'INVALID', code: 'INVALID_ENTRY', message: 'Entry must be a string or object with name.' };
      }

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

/**
 * Stage A: Validate a Multi-Collection Index and compute local `subsetOf` statuses.
 * Missing parent setIds in lightweight/cross-referencing indexes degrade to `UNAVAILABLE`
 * rather than rejecting the index or child collection.
 */
export function validateIndex(indexDoc, options = {}) {
  if (!isPlainObject(indexDoc)) {
    return { status: 'INVALID', errors: ['Index must be a JSON object.'], warnings: [], subsetStatuses: {} };
  }
  const extraIdx = hasOnlyKeys(indexDoc, INDEX_ALLOWED_KEYS);
  if (extraIdx) {
    return { status: 'INVALID', errors: [`Unknown index property: ${extraIdx}`], warnings: [], subsetStatuses: {} };
  }
  for (const req of ['schemaVersion', 'name', 'updatedAt', 'collections']) {
    if (!Object.hasOwn(indexDoc, req)) {
      return { status: 'INVALID', errors: [`Missing required field: ${req}`], warnings: [], subsetStatuses: {} };
    }
  }
  if (indexDoc.schemaVersion !== '1.0' || !Array.isArray(indexDoc.collections)) {
    return { status: 'INVALID', errors: ['Invalid schemaVersion or collections array.'], warnings: [], subsetStatuses: {} };
  }

  const errors = [];
  const warnings = [];
  const bySetId = new Map();
  const subsetStatuses = {};

  for (const col of indexDoc.collections) {
    if (!isPlainObject(col)) {
      errors.push('Each collection item must be an object.');
      continue;
    }
    const extraItem = hasOnlyKeys(col, INDEX_ITEM_KEYS);
    if (extraItem) {
      errors.push(`Unknown collection item property: ${extraItem}`);
      continue;
    }
    if (!HEX32_RE.test(col.setId) || !Number.isInteger(col.count) || col.count < 1 || (col.type !== 'rule' && col.type !== 'list')) {
      errors.push(`Invalid collection summary for ${col.name ?? '(unnamed)'}`);
      continue;
    }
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

  // Per-relation Stage A (and optional Stage B if resolvedEntries map supplied)
  const resolvedEntries = options.resolvedEntries ?? {};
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
      if (
        Object.hasOwn(resolvedEntries, col.setId) &&
        Object.hasOwn(resolvedEntries, parentId) &&
        Array.isArray(resolvedEntries[col.setId]) &&
        Array.isArray(resolvedEntries[parentId])
      ) {
        const res = verifySubsetRelation(resolvedEntries[col.setId], resolvedEntries[parentId]);
        subsetStatuses[key] = res.status;
        if (res.status === 'INVALID') warnings.push(res.message);
      } else {
        subsetStatuses[key] = 'DECLARED';
      }
    }
  }

  return {
    status: 'VALID',
    errors,
    warnings,
    subsetStatuses,
    hasCycle: cycleFound,
  };
}
