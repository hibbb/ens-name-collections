// Verifies explicit ENS name lists and optional catalogs. No implicit network access.
import crypto from 'node:crypto';
import { identifyMembers } from './computeSetId.mjs';
import { checkManifest, checkIndex, checkEntries, parseBytes } from './validationInput.mjs';

// Local ceilings are implementation choices, never fields in a manifest.
function limit(resource) {
  return { status: 'UNVERIFIED', code: 'RESOURCE_LIMIT_EXCEEDED', message: resource + ' exceeds local budget.' };
}

function exceedsEntries(items, options) {
  return Array.isArray(items) && items.length > (options.maxEntries ?? 2_000_000);
}

function tooLarge(bytes, options) {
  return bytes.byteLength > (options.maxBytes ?? 32 * 1024 * 1024);
}

const HEX32_RE = /^0x[0-9a-f]{64}$/;
const ASCII_LABEL_RE = /^[a-z0-9]+$/;

// An explicit table is authoritative. Never substitute the latest available data.
function forUnicode(version, options) {
  const { normalizers, supportedUnicodeVersions: versions } = options;
  if (normalizers !== undefined) {
    if (!isPlainObject(normalizers) || !Object.hasOwn(normalizers, version)) return null;
    const normalize = normalizers[version];
    if (typeof normalize !== 'function') return null;
    return { normalize };
  }
  if (options.normalize !== undefined) {
    return typeof options.normalize === 'function' && Array.isArray(versions) &&
      versions.length === 1 && versions[0] === version ? options : null;
  }
  // Built-in fast path covers only a restricted ASCII subset of Unicode 16.
  if (version !== '16.0.0') return null;
  if (versions !== undefined && (!Array.isArray(versions) || !versions.includes(version))) return null;
  return options;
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

function isValidDomainSyntax(name) {
  if (typeof name !== 'string' || name.length < 3 || name.trim() !== name) return false;
  if (/[\s\uD800-\uDFFF]/u.test(name)) return false;
  const labels = name.split('.');
  if (labels.length < 2) return false;
  return labels.every((lbl) => lbl.length > 0);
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
 * Validate raw bytes of an external `entriesUri` JSON array payload.
 * Rejects UTF-8 BOM, computes raw-byte SHA-256 BEFORE parsing, and ensures non-empty array.
 */
export function validateListPayloadBytes(rawBytes, expectedSha256, options = {}) {
  const issue = byteIssue(rawBytes, options);
  if (issue) return issue;
  if (typeof expectedSha256 !== 'string' || !HEX32_RE.test(expectedSha256)) {
    return { status: 'INVALID', code: 'INVALID_SHA256_FORMAT', message: 'entriesSha256 must be 0x + 64 lowercase hex chars.' };
  }

  const actualSha256 = '0x' + crypto.createHash('sha256').update(rawBytes).digest('hex');
  if (actualSha256 !== expectedSha256) {
    return {
      status: 'INVALID',
      code: 'ENTRIES_SHA256_MISMATCH',
      message: `Expected entriesSha256 ${expectedSha256}, got ${actualSha256}.`,
    };
  }

  const result = decode(rawBytes, options);
  if (result.status) return result;
  const parsed = result.value;
  if (exceedsEntries(parsed, options)) return limit('List length');
  if (!checkEntries(parsed)) {
    return { status: 'INVALID', code: 'INVALID_ENTRIES_ARRAY', message: 'External items must satisfy the inline entries schema.' };
  }
  return { status: 'VALID', entries: parsed, entriesSha256: actualSha256 };
}

export function validateManifest(manifest, options = {}) {
  const problem = versionIssue(manifest);
  if (problem) return problem;
  if (exceedsEntries(manifest.entries, options)) return limit('List length');
  if (!checkManifest(manifest)) {
    const issue = checkManifest.errors[0];
    return { status: 'INVALID', code: 'SCHEMA_VIOLATION', message: issue.instancePath + ' ' + issue.message };
  }
  if (manifest.supersededBy === manifest.setId) {
    return { status: 'INVALID', code: 'SELF_SUPERSEDED', message: 'A collection cannot supersede itself.' };
  }

  const version = manifest.normalization.unicode;
  const selected = forUnicode(version, options);
  if (!selected) return unsupported(version);

  let entries = manifest.entries;
  if (!Object.hasOwn(manifest, 'entries')) {
    const payloads = options.externalPayloads ?? {};
    const uri = manifest.entriesUri;
    if (!Object.hasOwn(payloads, uri) || payloads[uri] == null) {
      return { status: 'UNVERIFIED', code: 'EXTERNAL_PAYLOAD_UNAVAILABLE', message: 'Missing external list.' };
    }
    const payload = validateListPayloadBytes(payloads[uri], manifest.entriesSha256, options);
    if (payload.status !== 'VALID') return payload;
    entries = payload.entries;
  }

  for (const name of entries) {
    const result = checkNormalizedName(name, version, selected);
    if (result.status !== 'VALID') return result;
  }

  const computed = identifyMembers(entries);
  if (computed.count !== manifest.count) {
    return { status: 'INVALID', code: 'COUNT_MISMATCH', message: 'Unique member count differs.' };
  }
  if (computed.setId !== manifest.setId) {
    return { status: 'INVALID', code: 'SET_ID_MISMATCH', message: 'Membership identifier differs.' };
  }
  return { status: 'VALID', ...computed };
}

// Byte entry points preserve information lost by ordinary JSON.parse.
function byteIssue(bytes, options) {
  if (!(bytes instanceof Uint8Array)) {
    return { status: 'UNVERIFIED', code: 'RAW_BYTES_REQUIRED', message: 'Supply the original bytes as Uint8Array.' };
  }
  return tooLarge(bytes, options) ? limit('Document') : null;
}

function decode(bytes, options) {
  const issue = byteIssue(bytes, options);
  if (issue) return issue;
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return { status: 'INVALID', code: 'UTF8_BOM_FORBIDDEN', message: 'UTF-8 BOM is forbidden.' };
  }
  try {
    return { value: parseBytes(bytes) };
  } catch (error) {
    return { status: 'INVALID', code: error instanceof TypeError ? 'INVALID_UTF8' : 'INVALID_JSON', message: error.message };
  }
}

export function validateManifestBytes(bytes, options = {}) {
  const parsed = decode(bytes, options);
  return parsed.status ? parsed : validateManifest(parsed.value, options);
}

function indexFailure(issue) {
  const errors = issue.status === 'INVALID' ? [issue.message] : [];
  return { ...issue, errors, warnings: [], manifestStatuses: {} };
}

export function validateIndexBytes(bytes, options = {}) {
  const parsed = decode(bytes, options);
  return parsed.status ? indexFailure(parsed) : validateIndex(parsed.value, options);
}

function resolveSummary(col, options) {
  const payloads = options.manifestPayloads ?? {};
  if (!Object.hasOwn(payloads, col.manifestUri) || payloads[col.manifestUri] == null) {
    return { status: 'UNVERIFIED', code: 'MANIFEST_UNAVAILABLE' };
  }
  const bytes = payloads[col.manifestUri];
  const issue = byteIssue(bytes, options);
  if (issue) return issue;
  if (col.manifestSha256 && col.manifestSha256 !== '0x' + crypto.createHash('sha256').update(bytes).digest('hex')) {
    return { status: 'INVALID', code: 'MANIFEST_SHA256_MISMATCH' };
  }
  const parsed = decode(bytes, options);
  if (parsed.status) return parsed;
  const doc = parsed.value;
  const result = validateManifest(doc, options);
  if (result.status !== 'VALID') return result;
  if (result.setId !== col.setId || result.count !== col.count) {
    return { status: 'INVALID', code: 'SUMMARY_MISMATCH' };
  }
  return result;
}

// Catalog validity does not vouch for the manifests it references.
export function validateIndex(indexDoc, options = {}) {
  const problem = versionIssue(indexDoc);
  if (problem) return indexFailure(problem);
  if (Array.isArray(indexDoc.collections) && indexDoc.collections.length > (options.maxCollections ?? 1000)) {
    return indexFailure(limit('Index size'));
  }
  if (!checkIndex(indexDoc)) {
    const issue = checkIndex.errors[0];
    return indexFailure({ status: 'INVALID', code: 'SCHEMA_VIOLATION', message: issue.instancePath + ' ' + issue.message });
  }
  const ids = new Set();
  for (const { setId } of indexDoc.collections) {
    if (ids.has(setId)) {
      return indexFailure({ status: 'INVALID', code: 'DUPLICATE_SET_ID', message: 'Repeated setId in index.' });
    }
    ids.add(setId);
  }
  const warnings = [];
  const manifestStatuses = {};
  for (const col of indexDoc.collections) {
    const { status, code } = resolveSummary(col, options);
    manifestStatuses[col.setId] = { status, code };
    if (status === 'INVALID') warnings.push(`${col.manifestUri}: ${code}`);
  }
  return { status: 'VALID', errors: [], warnings, manifestStatuses };
}
