import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { ens_normalize as normalize16 } from 'norm16';
import { ens_normalize as normalize17 } from 'norm17';
import { DOMAIN_TAG, computeSetId } from './computeSetId.mjs';
import { digitNames, normalizeForPublication } from './generate.mjs';
import {
  validateManifestBytes, validateManifest, validateListPayloadBytes,
  validateIndexBytes, validateIndex,
} from './validateManifest.mjs';

const read = path => readFileSync(new URL('../' + path, import.meta.url));
const bytes = obj => Buffer.from(JSON.stringify(obj));
const digest = raw => '0x' + createHash('sha256').update(raw).digest('hex');
const normalizers = { '16.0.0': normalize16, '17.0.0': normalize17 };
const raw999 = read('examples/999-club.entries.json');
const club = JSON.parse(read('examples/999-club.collection.json'));
const externalPayloads = { [club.entriesUri]: raw999 };
const options = { normalizers, externalPayloads };
const { domainTag, vectors } = JSON.parse(read('test-vectors/test-vectors.json'));
assert.equal(domainTag, DOMAIN_TAG);
assert.equal(new Set(vectors.map(v => v.id)).size, vectors.length);

for (const v of vectors) {
  const raw = v.file ? read(v.file) : v.rawManifest ? Buffer.from(v.rawManifest) : bytes(v.manifest);
  const inputs = v.file ? externalPayloads : v.rawEntries === undefined ? {} :
    { [v.manifest.entriesUri]: Buffer.from(v.rawEntries) };
  const result = validateManifestBytes(raw, { normalizers, externalPayloads: inputs });
  assert.equal(result.status, v.expectedStatus, v.id + ' ' + v.scenario);
  assert.equal(result.code, v.expectedCode, v.id + ' ' + result.message);
  if (result.status === 'VALID') {
    if (v.id === 'TV-36') assert.deepEqual(result.entries, ['\ufa11.eth', '😀.eth']);
    assert.equal(result.count, v.expectedCount ?? v.manifest.count);
    assert.equal(result.setId, v.expectedSetId ?? v.manifest.setId);
    assert.equal(result.entries.length, result.count);
    assert.deepEqual(computeSetId(result.entries), { count: result.count, setId: result.setId });
  } else {
    assert.equal(result.entries, undefined);
  }
}

// The publisher's tool is independent of validation. Reproduce the pinned file.
const digits = digitNames(3);
assert.deepEqual(raw999, Buffer.from(JSON.stringify(digits) + '\n'));
assert.deepEqual(validateManifest(club, options).entries, digits);
assert.deepEqual(digitNames(3, { palindrome: true }), digits.filter(n => n[0] === n[2]));
assert.equal(digitNames(6, { palindrome: true }).length, 1000);
assert.throws(() => digitNames(7), RangeError);
assert.deepEqual(normalizeForPublication(['A.eth', 'a.eth'], normalize16), ['a.eth']);
assert.throws(() => computeSetId(['\ud800.eth']));
const { entriesUri, entriesSha256, ...header } = club;
const inline = { ...header, entries: [...digits].reverse().concat('000.eth'), name: 'Alias' };
assert.deepEqual(validateManifest(inline, options), validateManifest(club, options));
assert.equal(validateManifest({ ...inline, entries: [...digits.slice(1), '1000.eth'] }).code, 'SET_ID_MISMATCH');

// New documents cannot contain executable definitions, redundant scopes or derived identifiers.
const mixed = JSON.parse(read('examples/mixed.collection.json'));
for (const unicode of ['016.0.0', '16.00.0', '16.0.01']) {
  const normalization = { standard: 'ensip-15', unicode };
  assert.equal(validateManifest({ ...mixed, normalization }, {
    normalizers: { [unicode]: normalize16 },
  }).code, 'SCHEMA_VIOLATION');
}
assert.equal(validateManifest({ ...mixed, description: 'x', publisher: 'y', license: 'z' }).status, 'VALID');
assert.deepEqual(validateManifest(mixed, options).entries, ['a.eth', 'b.a.eth', 'example.xyz']);
for (const patch of [
  { definition: { type: 'rule' } }, { scope: { tlds: ['eth'], labelDepth: 1 } },
  { entries: [{ name: 'a.eth', labelhash: mixed.setId, namehash: mixed.setId }] },
  { type: 'list' }, { slug: 's'.repeat(65) }, { description: 'd'.repeat(281) },
  { updatedAt: 'yesterday' }, { source: 'relative' }, { entries: ['a.eth', ' b.eth'] },
  { entries: ['a.eth', '\ud800.eth'] }, { entries: ['a.eth', 'foo_bar.eth'] },
]) assert.equal(validateManifest({ ...mixed, ...patch }, options).status, 'INVALID');
assert.equal(validateManifest({ ...mixed, name: '😀'.repeat(128), supersededBy: club.setId }).status, 'VALID');
assert.equal(validateManifest({ ...mixed, name: '😀'.repeat(129) }).status, 'INVALID');
assert.equal(validateManifest(mixed, { normalizers: {} }).status, 'UNVERIFIED');
assert.equal(validateManifest(mixed, { normalize: normalize17 }).status, 'UNVERIFIED');
assert.equal(validateManifest(mixed, { normalize: normalize16, supportedUnicodeVersions: ['16.0.0'] }).status, 'VALID');
assert.equal(validateManifest(mixed, { normalizers: Object.create(normalizers) }).status, 'UNVERIFIED');
assert.equal(validateManifest({ ...mixed, entries: ['\u4e2d.eth'] }).status, 'UNVERIFIED');

// Verify raw bytes before parsing, including object-key escapes and array shape.
const bom = Buffer.from('\ufeff{}');
for (const check of [validateManifestBytes, validateIndexBytes,
  raw => validateListPayloadBytes(raw, typeof raw === 'string' ? entriesSha256 : digest(raw))]) {
  assert.equal(check(bom).code, 'UTF8_BOM_FORBIDDEN');
  assert.equal(check(new Uint8Array([255])).code, 'INVALID_UTF8');
  assert.equal(check('{}').code, 'RAW_BYTES_REQUIRED');
  assert.equal(check(Buffer.from('{"name":1,"n\\u0061me":2}')).code, 'INVALID_JSON');
}
assert.equal(validateListPayloadBytes(bom, entriesSha256).code, 'ENTRIES_SHA256_MISMATCH');
for (const raw of [bytes([]), bytes({ entries: digits }), bytes([{ name: '000.eth' }])]) {
  assert.equal(validateListPayloadBytes(raw, digest(raw)).code, 'INVALID_ENTRIES_ARRAY');
}
assert.equal(validateManifest(club, { externalPayloads: { [entriesUri]: raw999.toString() } }).code, 'RAW_BYTES_REQUIRED');
assert.equal(validateManifest(club, { ...options, maxEntries: 999 }).code, 'RESOURCE_LIMIT_EXCEEDED');
assert.equal(validateManifest(inline, { maxEntries: 1000 }).code, 'RESOURCE_LIMIT_EXCEEDED');
assert.equal(validateManifestBytes(bytes(mixed), { maxBytes: 1 }).code, 'RESOURCE_LIMIT_EXCEEDED');

// A catalog is valid independently of the resolution of each source.
const indexBytes = read('examples/sample-index.json');
const index = JSON.parse(indexBytes);
const [first, second] = index.collections;
const manifestPayloads = Object.fromEntries(index.collections.map(({ manifestUri }) =>
  [manifestUri, read('examples/' + new URL(manifestUri).pathname.slice(1))]));
const withFiles = { ...options, manifestPayloads };
const catalog = validateIndexBytes(indexBytes, withFiles);
assert.equal(catalog.status, 'VALID');
for (const item of index.collections) {
  assert.equal(catalog.manifestStatuses[item.setId].status, 'VALID');
  assert.equal(validateIndex(index).manifestStatuses[item.setId].status, 'UNVERIFIED');
}
const one = patch => ({ ...index, collections: [{ ...first, ...patch }] });
for (const [result, code] of [
  [validateIndex(index, { maxCollections: 1 }), 'RESOURCE_LIMIT_EXCEEDED'],
  [validateIndex({ ...index, collections: [first, first] }), 'DUPLICATE_SET_ID'],
  [validateIndexBytes(indexBytes, { maxBytes: 1 }), 'RESOURCE_LIMIT_EXCEEDED'],
  [validateIndex({ ...index, schemaVersion: '1.1' }), 'UNSUPPORTED_SCHEMA_VERSION'],
  [validateIndex({ ...index, schemaVersion: null }), 'INVALID_SCHEMA_VERSION'],
  [validateIndex({ ...index, publisher: '' }), 'SCHEMA_VIOLATION'],
  [validateIndex(one({ tags: [''] })), 'SCHEMA_VIOLATION'],
  ...[{ type: 'list' }, { subsetOf: [second.setId] }, { slug: 'x'.repeat(65) },
    { manifestUri: undefined }, { manifestUri: 'relative' }, { count: 0 }, { tags: ['x', 'x'] }]
    .map(patch => [validateIndex(one(patch)), 'SCHEMA_VIOLATION']),
]) {
  assert.equal(result.code, code);
  assert.deepEqual(result.manifestStatuses, {});
}
assert.equal(validateIndex(one({ slug: 'x'.repeat(64) })).status, 'VALID');
assert.equal(validateIndex({ ...one({ tags: ['x'] }), publisher: 'y' }).status, 'VALID');
assert.equal(validateIndex(one({}), { manifestPayloads: {} }).manifestStatuses[first.setId].code, 'MANIFEST_UNAVAILABLE');
const repeat = validateManifestBytes(manifestPayloads[second.manifestUri], options);
const members = new Set(validateManifest(club, options).entries);
assert.ok(repeat.count < members.size && repeat.entries.every(name => members.has(name)));
assert.equal(validateIndex(one({ count: 999 }), withFiles).manifestStatuses[first.setId].code, 'SUMMARY_MISMATCH');
assert.equal(validateIndex(one({ setId: mixed.setId }), withFiles).manifestStatuses[mixed.setId].code, 'SUMMARY_MISMATCH');
const bySource = (item, data, opts = options) => validateIndex(index, {
  ...opts, manifestPayloads: { ...manifestPayloads, [item.manifestUri]: data },
}).manifestStatuses;
const tampered = bySource(first, Buffer.concat([manifestPayloads[first.manifestUri], Buffer.from(' ')]));
assert.equal(tampered[first.setId].code, 'MANIFEST_SHA256_MISMATCH');
assert.equal(tampered[second.setId].status, 'VALID');
assert.equal(bySource(first, '{}')[first.setId].code, 'RAW_BYTES_REQUIRED');
assert.equal(bySource(second, bytes({ schemaVersion: '1.1' }))[second.setId].code, 'UNSUPPORTED_SCHEMA_VERSION');
const newer = JSON.parse(manifestPayloads[second.manifestUri]);
newer.normalization.unicode = '17.0.0';
const both = bySource(second, bytes(newer));
assert.equal(both[first.setId].status, 'VALID');
assert.equal(both[second.setId].status, 'VALID');
const partial = bySource(second, bytes(newer), { externalPayloads, normalizers: { '16.0.0': normalize16 } });
assert.equal(partial[first.setId].status, 'VALID');
assert.equal(partial[second.setId].code, 'UNSUPPORTED_UNICODE_VERSION');

// A self-consistent snapshot can still omit a name from its advertised category.
const incomplete = digits.slice(1);
const checked = validateManifest({ ...header, ...computeSetId(incomplete), entries: incomplete }, options);
assert.equal(checked.status, 'VALID');
assert.notEqual(checked.setId, computeSetId(digits).setId);

// Check the JSON in the proposal itself.
const blocks = [...read('ensips/x.md').toString().matchAll(/```json\n([\s\S]+?)\n```/g)];
assert.equal(blocks.length, 3);
for (const [i, [, text]] of blocks.entries()) {
  const doc = Buffer.from(text);
  if (i < 2) assert.equal(validateManifestBytes(doc, withFiles).status, 'VALID');
  else {
    const sample = validateIndexBytes(doc, withFiles);
    assert.equal(sample.status, 'VALID');
    assert.equal(sample.manifestStatuses[first.setId].status, 'VALID');
  }
}
console.log(`Verified ${vectors.length} vectors, 5 manifests, the index, generator and proposal examples.`);
