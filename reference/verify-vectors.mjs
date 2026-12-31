import { ens_normalize as normalize16 } from 'norm16';
import { ens_normalize as normalize17 } from 'norm17';
import { enumerateRule, exportInlineList, validateManifestBytes, validateIndexBytes } from './validateManifest.mjs';
const unicode16 = { normalize: normalize16, supportedUnicodeVersions: ['16.0.0'] };
const unicode17 = { normalize: normalize17, supportedUnicodeVersions: ['17.0.0'] };
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeSetId } from './computeSetId.mjs';
import {
  normalizeEntriesForAuthoring,
  validateIndex,
  validateListPayloadBytes,
  validateManifest,
  verifySubsetRelation,
} from './validateManifest.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

function loadJson(relPath) {
  return JSON.parse(fs.readFileSync(path.join(root, relPath), 'utf8'));
}

function getVec(tvDoc, id) {
  const vec = tvDoc.vectors.find((v) => v.id === id);
  assert.ok(vec, `Missing vector ${id}`);
  return vec;
}

const tvDoc = loadJson('test-vectors/test-vectors.json');

// 1. TV-01 & Example 1: Parse 999-club.collection.json RULE (NOT hardcoded entries!)
const club999Doc = loadJson('examples/999-club.collection.json');
const club999Val = validateManifest(club999Doc);
assert.equal(club999Val.status, 'VALID', `999 Club validation failed: ${club999Val.message}`);
const tv01 = getVec(tvDoc, 'TV-01');
assert.equal(club999Val.count, tv01.expectedCount);
assert.equal(club999Val.setId, tv01.expectedSetId);

// 2. Verify remaining example manifests via validateManifest()
const rep3Doc = loadJson('examples/3d-repeating.collection.json');
const rep3Val = validateManifest(rep3Doc);
assert.equal(rep3Val.status, 'VALID', `3D Repeating failed: ${rep3Val.message}`);

const en5Doc = loadJson('examples/en-5-letter-sample.collection.json');
const en5Val = validateManifest(en5Doc);
assert.equal(en5Val.status, 'VALID', `en-5-letter-sample failed: ${en5Val.message}`);

// 3. Verify sample-index.json with Stage A + Stage B subset verification
const indexDoc = loadJson('examples/sample-index.json');
const indexVal = validateIndex(indexDoc, {
  manifestPayloads: {
    [indexDoc.collections[0].manifestUri]: fs.readFileSync(path.join(root, 'examples/999-club.collection.json')),
    [indexDoc.collections[1].manifestUri]: fs.readFileSync(path.join(root, 'examples/3d-repeating.collection.json')),
  },
});
assert.equal(indexVal.status, 'VALID', `sample-index invalid: ${indexVal.errors.join(', ')}`);
assert.equal(indexVal.hasCycle, false);
assert.equal(indexVal.subsetStatuses[`${rep3Val.setId}->${club999Val.setId}`], 'VERIFIED');

// 4. TV-02: 999 Club minus 999.eth via rule exclude
const tv02 = getVec(tvDoc, 'TV-02');
const tv02Val = validateManifest(tv02.inputManifest);
assert.equal(tv02Val.status, tv02.expectedStatus);
assert.equal(tv02Val.count, tv02.expectedCount);
assert.equal(tv02Val.setId, tv02.expectedSetId);
assert.notEqual(tv02Val.setId, tv01.expectedSetId);

// 5. TV-03, TV-04a/b, TV-05a/b: Core hash vectors
for (const id of ['TV-03', 'TV-04a', 'TV-04b', 'TV-05a', 'TV-05b']) {
  const vec = getVec(tvDoc, id);
  const actual = computeSetId(vec.entries);
  assert.equal(actual.count, vec.expectedCount, `${id} count mismatch`);
  assert.equal(actual.setId, vec.expectedSetId, `${id} setId mismatch`);
  if (vec.equivalentEntries) {
    const equiv = computeSetId(vec.equivalentEntries);
    assert.equal(equiv.setId, vec.expectedSetId, `${id} order independence failed`);
  }
}

// 6. TV-06: Alphabet character order invariance
const tv06 = getVec(tvDoc, 'TV-06');
const reorderedClub = structuredClone(club999Doc);
reorderedClub.definition.labelConstraints.alphabet = tv06.alphabetVariant;
const tv06Val = validateManifest(reorderedClub);
assert.equal(tv06Val.status, tv06.expectedStatus);
assert.equal(tv06Val.setId, tv06.expectedSetId);

// 7. TV-07a: Authoring-time normalization vs TV-07b: strict published validation
const tv07a = getVec(tvDoc, 'TV-07a');
const normalized = normalizeEntriesForAuthoring(tv07a.rawEntries, (s) => s.toLowerCase());
assert.deepEqual(normalized, tv07a.expectedNormalized);
const tv07aRes = computeSetId(normalized);
assert.equal(tv07aRes.count, tv07a.expectedCount);
assert.equal(tv07aRes.setId, tv07a.expectedSetId);

const tv07b = getVec(tvDoc, 'TV-07b');
const tv07bVal = validateManifest(tv07b.inputManifest);
assert.equal(tv07bVal.status, tv07b.expectedStatus);
assert.equal(tv07bVal.code, tv07b.expectedCode);

// 8. TV-08: Invalid underscore name
const tv08 = getVec(tvDoc, 'TV-08');
const tv08Val = validateManifest(tv08.inputManifest);
assert.equal(tv08Val.status, tv08.expectedStatus);
assert.equal(tv08Val.code, tv08.expectedCode);

// 9. TV-09: Non-ASCII Emoji list mode (UNVERIFIED without normalizer, VALID with matching normalizer)
const tv09 = getVec(tvDoc, 'TV-09');
const tv09NoNorm = validateManifest(tv09.inputManifest);
assert.equal(tv09NoNorm.status, tv09.expectedStatusWithoutNormalizer);
const tv09WithNorm = validateManifest(tv09.inputManifest, unicode16);
assert.equal(tv09WithNorm.status, tv09.expectedStatusWithNormalizer);
assert.equal(tv09WithNorm.setId, tv09.expectedSetId);

// 10. TV-10a / TV-10b: Out-of-scope TLD and subdomain
for (const id of ['TV-10a', 'TV-10b']) {
  const vec = getVec(tvDoc, id);
  const res = validateManifest(vec.inputManifest);
  assert.equal(res.status, vec.expectedStatus, `${id} status`);
  assert.equal(res.code, vec.expectedCode, `${id} code`);
}

// 11. TV-11: SSoT mismatch (tampered labelhash)
const tv11 = getVec(tvDoc, 'TV-11');
const tv11Res = validateManifest(tv11.inputManifest, {
  computeLabelhash: () => '0x' + '1'.repeat(64),
});
assert.equal(tv11Res.status, tv11.expectedStatus);
assert.equal(tv11Res.code, tv11.expectedCode);

// 12. TV-12: List source exclusivity violation
const tv12 = getVec(tvDoc, 'TV-12');
const tv12Res = validateManifest(tv12.inputManifest);
assert.equal(tv12Res.status, tv12.expectedStatus);
assert.equal(tv12Res.code, tv12.expectedCode);

// 13. TV-13: External payload raw-byte SHA-256 and BOM rejection
const tv13 = getVec(tvDoc, 'TV-13');
const rawBuf = Buffer.from(tv13.rawJson, 'utf8');
const extRes = validateListPayloadBytes(rawBuf, tv13.expectedEntriesSha256);
assert.equal(extRes.status, 'VALID');
assert.equal(computeSetId(extRes.entries).setId, tv13.expectedSetId);

const bomBuf = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), rawBuf]);
const bomSha = '0x' + crypto.createHash('sha256').update(bomBuf).digest('hex');
const bomRes = validateListPayloadBytes(bomBuf, bomSha);
assert.equal(bomRes.status, tv13.expectedBomStatus);
assert.equal(bomRes.code, tv13.expectedBomCode);

// 14. TV-14: Rule constraints (duplicates, bad bounds, labelDepth > 1, resource limit, unsupported Unicode)
const tv14 = getVec(tvDoc, 'TV-14');

const dupAlpha = structuredClone(club999Doc);
dupAlpha.definition.labelConstraints.alphabet = '00123';
assert.equal(validateManifest(dupAlpha).code, tv14.expectedDuplicateAlphabetCode);

const badBounds = structuredClone(club999Doc);
badBounds.definition.labelConstraints.minLength = 4;
badBounds.definition.labelConstraints.maxLength = 3;
assert.equal(validateManifest(badBounds).code, tv14.expectedBadBoundsCode);

const badDepth = structuredClone(club999Doc);
badDepth.scope.labelDepth = 2;
assert.equal(validateManifest(badDepth).code, tv14.expectedDepthCode);

const overLimit = validateManifest(club999Doc, { maxCandidates: 500 });
assert.equal(overLimit.status, 'UNVERIFIED');
assert.equal(overLimit.code, tv14.expectedLimitCode);

const badUnicode = validateManifest(club999Doc, { supportedUnicodeVersions: ['15.1.0'] });
assert.equal(badUnicode.status, 'UNVERIFIED');
assert.equal(badUnicode.code, tv14.expectedUnicodeCode);

// 15. TV-15: subsetOf two-stage verification (cycle, non-proper, missing parent -> UNAVAILABLE, valid inclusion)
const tv15 = getVec(tvDoc, 'TV-15');
const idA = '0x' + '1'.repeat(64);
const idB = '0x' + '2'.repeat(64);
const idC = '0x' + '3'.repeat(64);

const cyclicIdx = {
  schemaVersion: '1.0',
  name: 'Cyclic Index',
  updatedAt: '2026-12-25T00:00:00Z',
  collections: [
    { setId: idA, name: 'A', type: 'list', count: 10, manifestUri: 'https://example.org/a.json', subsetOf: [idB] },
    { setId: idB, name: 'B', type: 'list', count: 20, manifestUri: 'https://example.org/b.json', subsetOf: [idC] },
    { setId: idC, name: 'C', type: 'list', count: 30, manifestUri: 'https://example.org/c.json', subsetOf: [idA] },
  ],
};
const cyclicRes = validateIndex(cyclicIdx);
assert.equal(cyclicRes.hasCycle, true);
assert.equal(cyclicRes.subsetStatuses[`${idA}->${idB}`], tv15.expectedCycleStatus);
assert.equal(cyclicRes.subsetStatuses[`${idC}->${idA}`], tv15.expectedCycleStatus);

const nonProperIdx = {
  schemaVersion: '1.0',
  name: 'Non-Proper Index',
  updatedAt: '2026-12-25T00:00:00Z',
  collections: [
    { setId: idA, name: 'A', type: 'list', count: 10, manifestUri: 'https://example.org/a.json', subsetOf: [idB] },
    { setId: idB, name: 'B', type: 'list', count: 10, manifestUri: 'https://example.org/b.json' },
  ],
};
assert.equal(validateIndex(nonProperIdx).subsetStatuses[`${idA}->${idB}`], tv15.expectedNonProperStatus);

const missingParentIdx = {
  schemaVersion: '1.0',
  name: 'Lightweight External Ref Index',
  updatedAt: '2026-12-25T00:00:00Z',
  collections: [
    { setId: idA, name: 'A', type: 'list', count: 10, manifestUri: 'https://example.org/a.json', subsetOf: [idB] },
  ],
};
const missingRes = validateIndex(missingParentIdx);
assert.equal(missingRes.status, 'VALID');
assert.equal(missingRes.subsetStatuses[`${idA}->${idB}`], tv15.expectedMissingParentStatus);

assert.equal(verifySubsetRelation(['000.eth', '111.eth'], ['000.eth', '111.eth', '222.eth']).status, tv15.expectedVerifiedStatus);
assert.equal(verifySubsetRelation(['000.eth', '999.eth'], ['000.eth', '111.eth', '222.eth']).status, 'INVALID');

// 16. TV-16: Cross-platform 3-Digit disagreement (Platform B: 100.eth-999.eth)
const tv16 = getVec(tvDoc, 'TV-16');
const platformBEntries = Array.from(
  { length: tv16.rangeEnd - tv16.rangeStart + 1 },
  (_, i) => `${tv16.rangeStart + i}.eth`,
);
const platformBRes = computeSetId(platformBEntries);
assert.equal(platformBRes.count, tv16.expectedCount);
assert.equal(platformBRes.setId, tv16.expectedSetId);
assert.notEqual(platformBRes.setId, tv01.expectedSetId);

// 17. TV-17: Audit hardening checks
const tv17 = getVec(tvDoc, 'TV-17');

// 17a. Duplicate setId inside a single index MUST be rejected
const dupIndex = {
  schemaVersion: '1.0',
  name: 'Duplicate setId Index',
  updatedAt: '2026-12-25T00:00:00Z',
  collections: [
    { setId: idA, name: 'A1', type: 'list', count: 5, manifestUri: 'https://example.org/a1.json' },
    { setId: idA, name: 'A2', type: 'list', count: 10, manifestUri: 'https://example.org/a2.json' },
  ],
};
assert.equal(validateIndex(dupIndex).status, tv17.expectedDuplicateIndexStatus);

// 17b. re2Pattern inline flags forbidden
const flagClub = structuredClone(club999Doc);
flagClub.definition.labelConstraints.re2Pattern = '(?i)[0-9]{3}';
assert.equal(validateManifest(flagClub, { re2Test: (p, s) => new RegExp(p).test(s) }).code, tv17.expectedInlineFlagCode);

// 17c. re2Pattern internally anchored as ^(?:pattern)$ using a true RE2-compatible pattern (no backreferences)
const anchoredClub = structuredClone(club999Doc);
anchoredClub.definition.labelConstraints.re2Pattern = '00[0-9]';
const zeroZeroEntries = Array.from({ length: 10 }, (_, i) => `00${i}.eth`);
const zeroZeroExpected = computeSetId(zeroZeroEntries);
anchoredClub.count = zeroZeroExpected.count;
anchoredClub.setId = zeroZeroExpected.setId;
const anchoredRes = validateManifest(anchoredClub, { re2Test: (p, s) => new RegExp(p).test(s) });
assert.equal(anchoredRes.status, 'VALID');
assert.equal(anchoredRes.count, tv17.expectedAnchoredMatchCount);

// Confirm partial pattern '00' does NOT match '001' due to internal full-label anchoring
const partialClub = structuredClone(club999Doc);
partialClub.definition.labelConstraints.re2Pattern = '00';
const partialRes = validateManifest(partialClub, { re2Test: (p, s) => new RegExp(p).test(s) });
assert.equal(partialRes.status, 'INVALID');
assert.equal(partialRes.code, 'EMPTY_COLLECTION');

// 17d. Unnormalized uppercase scope.tlds rejected
const upperTld = structuredClone(club999Doc);
upperTld.scope.tlds = ['ETH'];
assert.equal(validateManifest(upperTld).code, tv17.expectedUnnormalizedTldCode);

// 17e. Unused valid in-scope exclude entry treated as harmless no-op
const unusedEx = structuredClone(club999Doc);
unusedEx.definition.labelConstraints.exclude = ['abc.eth'];
const unusedExRes = validateManifest(unusedEx);
assert.equal(unusedExRes.status, tv17.expectedUnusedExcludeStatus);
assert.equal(unusedExRes.setId, tv01.expectedSetId);

// 17f. supersededBy === setId rejected
const selfSup = structuredClone(club999Doc);
selfSup.deprecated = true;
selfSup.supersededBy = club999Doc.setId;
assert.equal(validateManifest(selfSup).code, tv17.expectedSelfSupersededCode);

// TV-18. Schema constraints apply to both inline and external content.
const tv18 = getVec(tvDoc, 'TV-18');
for (const patch of [{ slug: 'a'.repeat(65) }, { description: 'x'.repeat(281) },
  { source: 'relative' }, { updatedAt: 'yesterday' }, { deprecated: 1 }, { extra: false }]) {
  assert.equal(validateManifest({ ...en5Doc, ...patch }).status, tv18.expectedInvalid);
}
assert.equal(validateManifest({ ...en5Doc, name: '😀'.repeat(tv18.nameLength) }).status, 'VALID');
const [parent, child] = indexDoc.collections;
const { manifestUri, ...noUri } = parent;
for (const item of [noUri, { ...child, subsetOf: [parent.setId, parent.setId] }]) {
  assert.equal(validateIndex({ ...indexDoc, collections: [item] }).status, tv18.expectedInvalid);
}

// TV-19. Raw input is necessary to detect escaped duplicate keys.
const tv19 = getVec(tvDoc, 'TV-19');
const bytes = doc => Buffer.from(JSON.stringify(doc));
const digest = data => '0x' + crypto.createHash('sha256').update(data).digest('hex');
const duplicate = doc => Buffer.from('{"n\\u0061me":"ignored",' + JSON.stringify(doc).slice(1));
assert.equal(validateManifestBytes(duplicate(en5Doc)).code, tv19.expectedCode);
assert.equal(validateIndexBytes(duplicate(indexDoc)).code, tv19.expectedCode);
assert.equal(validateManifestBytes(bytes(en5Doc)).status, 'VALID');
assert.equal(validateIndexBytes(bytes(indexDoc)).status, 'VALID');
const repeated = Buffer.from(tv19.external);
assert.equal(validateListPayloadBytes(repeated, digest(repeated)).code, tv19.expectedCode);
const short = bytes(['x']);
assert.equal(validateListPayloadBytes(short, digest(short)).status, 'INVALID');
assert.equal(validateManifestBytes(Buffer.from([0xff])).status, 'INVALID');
assert.equal(validateIndexBytes(Buffer.concat([Buffer.from([239,187,191]), bytes(indexDoc)])).status, 'INVALID');

// TV-20. Select Unicode data before calling a normalizer, including for TLDs.
const tv20 = getVec(tvDoc, 'TV-20');
function singleton(name, unicode = '16.0.0') {
  return { ...en5Doc, ...computeSetId([name]), normalization: { standard: 'ensip-15', unicode },
    definition: { type: 'list', entries: [name] } };
}
const recent = singleton(tv20.entry);
assert.equal(validateManifest(recent, unicode16).status, tv20.expected16);
assert.equal(validateManifest(recent, unicode17).status, 'UNVERIFIED');
assert.equal(validateManifest(recent, { normalize: normalize17 }).status, 'UNVERIFIED');
assert.equal(validateManifest(singleton(tv20.entry, '17.0.0'), unicode17).status, tv20.expected17);
assert.equal(validateManifest(singleton('a.eth', '99.0.0')).status, 'UNVERIFIED');
assert.equal(validateManifest(singleton('_foo.eth')).status, 'UNVERIFIED');
assert.equal(validateManifest(singleton('_foo.eth'), unicode16).status, 'VALID');

// TV-21. An invalid source cannot verify an edge or invalidate a different source.
const tv21 = getVec(tvDoc, 'TV-21');
const original = bytes(club999Doc);
const edge = child.setId + '->' + parent.setId;
function bind(patch, payload = original) {
  return validateIndexBytes(bytes({ ...indexDoc, collections: [{ ...parent, ...patch }, child] }), {
    manifestPayloads: { [manifestUri]: payload, [child.manifestUri]: bytes(rep3Doc) },
  });
}
const pin = { manifestSha256: digest(original) };
assert.equal(bind(pin).subsetStatuses[edge], 'VERIFIED');
for (const patch of [{ count: 999 }, { type: 'list' }]) {
  const r = bind(patch);
  assert.equal(r.status, 'VALID');
  assert.equal(r.manifestStatuses[parent.setId].code, tv21.expectedMismatch);
  assert.equal(r.manifestStatuses[child.setId].status, 'VALID');
  assert.equal(r.subsetStatuses[edge], 'UNAVAILABLE');
}
assert.equal(bind({ setId: idA }).manifestStatuses[idA].code, tv21.expectedMismatch);
assert.equal(bind(pin, Buffer.concat([original, Buffer.from(' ')])).manifestStatuses[parent.setId].code, tv21.expectedDigest);
assert.equal(bind({}, duplicate(club999Doc)).manifestStatuses[parent.setId].code, 'INVALID_JSON');
assert.equal(validateIndex(indexDoc).manifestStatuses[parent.setId].status, 'UNVERIFIED');
assert.equal(validateIndex(indexDoc, { resolvedEntries: {
  [parent.setId]: club999Val.entries, [child.setId]: rep3Val.entries,
} }).subsetStatuses[edge], 'DECLARED');

// TV-22. The minimum reader needs no network, graph, regex or ENS hash helpers.
const tv22 = getVec(tvDoc, 'TV-22');
const pairList = loadJson('examples/binary-pairs.list.json');
const pairRule = loadJson('examples/binary-pairs.rule.json');
const minimal = { inlineOnly: true };
const pair = validateManifestBytes(bytes(pairList), minimal);
assert.equal(pair.status, 'VALID');
assert.equal(pair.setId, tv22.expectedSetId);
assert.deepEqual(pair.entries, tv22.entries);
assert.equal(validateManifest(pairRule, minimal).status, 'UNVERIFIED');
assert.equal(validateManifest({ ...pairRule, count: 0 }, minimal).status, 'INVALID');
const projected = exportInlineList(bytes(pairRule));
assert.deepEqual(projected.manifest, pairList);
assert.deepEqual(validateManifestBytes(projected.bytes, minimal).entries, pair.entries);
assert.equal(exportInlineList(bytes({ ...pairRule, count: 3 })).status, 'INVALID');

// TV-23. Expand a verified filter, retain provenance and reject incomplete conversions.
const tv23 = getVec(tvDoc, 'TV-23');
const patternSource = { ...anchoredClub, source: 'https://example.org/series', license: 'CC0-1.0' };
assert.equal(exportInlineList(bytes(patternSource)).code, tv23.missingEngine);
// Only the fixed test pattern is recognized by this fixture adapter.
const expansion = exportInlineList(bytes(patternSource), { re2Test: (pattern, label) => {
  assert.equal(pattern, '^(?:00[0-9])$');
  return label.startsWith('00');
} });
assert.equal(expansion.status, 'VALID');
assert.deepEqual(expansion.manifest.definition.entries, zeroZeroEntries);
assert.equal(expansion.manifest.source, patternSource.source);
assert.equal(expansion.manifest.license, patternSource.license);
assert.equal(validateManifestBytes(expansion.bytes, minimal).setId, anchoredClub.setId);
const hinted = { ...singleton('a.eth'), definition: { type: 'list', entries: [{ name: 'a.eth', labelhash: idA }] } };
assert.equal(exportInlineList(bytes(hinted)).code, tv23.missingHash);
assert.equal(exportInlineList(bytes(hinted), { computeLabelhash: () => idB }).status, 'INVALID');
assert.deepEqual(exportInlineList(bytes(hinted), { computeLabelhash: () => idA }).manifest.definition.entries, ['a.eth']);
const payload = bytes(pair.entries);
const external = { ...pairList, definition: { type: 'list', entriesUri: manifestUri, entriesSha256: digest(payload) } };
assert.equal(exportInlineList(bytes(external)).status, 'UNVERIFIED');
const supplied = { externalPayloads: { [manifestUri]: payload } };
assert.deepEqual(exportInlineList(bytes(external), supplied).manifest, pairList);
assert.equal(validateManifest(external, { ...supplied, ...minimal }).status, 'UNVERIFIED');

// TV-24. Deferring Stage B retains Stage A diagnostics. Local limits never imply an empty set.
const tv24 = getVec(tvDoc, 'TV-24');
const deferred = validateIndex(indexDoc, { verifySubsets: false, manifestPayloads: {
  [manifestUri]: original, [child.manifestUri]: bytes(rep3Doc),
} });
assert.equal(deferred.subsetStatuses[edge], tv24.deferred);
assert.equal(deferred.manifestStatuses[parent.setId].status, 'VALID');
assert.equal(validateIndex(cyclicIdx, { verifySubsets: false }).subsetStatuses[idA + '->' + idB], 'INVALID');
const extreme = structuredClone(pairRule);
extreme.definition.labelConstraints = { alphabet: '0', minLength: 1, maxLength: 1e12 };
for (const result of [
  validateManifest(extreme), validateManifest(pairRule, { maxCandidates: 3 }),
  validateManifest(pairList, { maxEntries: 3 }), validateManifestBytes(bytes(pairList), { maxBytes: 1 }),
  validateIndex(indexDoc, { maxCollections: 2 }), validateIndexBytes(bytes(indexDoc), { maxBytes: 1 }),
  validateManifest(external, { ...supplied, maxEntries: 3 }),
  validateListPayloadBytes(payload, digest(payload), { maxBytes: 1 }),
]) {
  assert.equal(result.status, 'UNVERIFIED');
  assert.equal(result.code, tv24.exceeded);
  assert.equal(result.entries, undefined);
}
assert.equal(validateManifest(pairRule, { maxCandidates: 4 }).status, 'VALID');

// TV-25. Route by the exact version before interpreting any fields or executing rules.
const tv25 = getVec(tvDoc, 'TV-25');
for (const schemaVersion of tv25.unsupported) {
  const future = { ...pairRule, schemaVersion, newConstraint: true };
  for (const result of [
    validateManifestBytes(bytes(future)), enumerateRule(future), exportInlineList(bytes(future)),
    validateIndexBytes(bytes({ schemaVersion, catalog: [] })), validateManifest({ schemaVersion }),
  ]) {
    assert.equal(result.status, tv25.expectedUnsupported);
    assert.equal(result.code, 'UNSUPPORTED_SCHEMA_VERSION');
    assert.equal(result.entries, undefined);
    assert.equal(result.bytes, undefined);
  }
}
for (const schemaVersion of [undefined, ...tv25.malformed]) {
  for (const result of [validateManifestBytes(bytes({ ...pairList, schemaVersion })),
    validateIndexBytes(bytes({ ...indexDoc, schemaVersion }))]) {
    assert.equal(result.status, tv25.expectedMalformed);
    assert.equal(result.code, 'INVALID_SCHEMA_VERSION');
  }
}
const ambiguous = Buffer.from('{"schemaVersion":"1.1","schemaVersion":"1.0"}');
assert.equal(validateManifestBytes(ambiguous).code, 'INVALID_JSON');
assert.equal(validateIndexBytes(ambiguous).code, 'INVALID_JSON');

// TV-26. Never drop unknown fields. An unsupported target does not taint other sources.
const tv26 = getVec(tvDoc, 'TV-26');
const extended = structuredClone(pairRule);
extended.definition.labelConstraints[tv26.unknownPredicate] = '0';
assert.equal(exportInlineList(bytes(extended)).status, 'INVALID');
assert.equal(validateManifest({ ...pairList, [tv26.unknownField]: 'blue' }).status, 'INVALID');
assert.equal(validateIndex({ ...indexDoc, [tv26.unknownField]: 'blue' }).status, 'INVALID');
const newerBytes = bytes({ ...club999Doc, schemaVersion: '1.1' });
const isolated = bind({ manifestSha256: digest(newerBytes) }, newerBytes);
assert.equal(isolated.status, 'VALID');
assert.equal(isolated.manifestStatuses[parent.setId].code, 'UNSUPPORTED_SCHEMA_VERSION');
assert.equal(isolated.manifestStatuses[child.setId].status, 'VALID');
assert.equal(isolated.subsetStatuses[edge], tv26.expectedRelation);
assert.equal(bind(pin, newerBytes).manifestStatuses[parent.setId].code, 'MANIFEST_SHA256_MISMATCH');

// TV-27. A snapshot may change representation, never scope, normalization or membership.
const tv27 = getVec(tvDoc, 'TV-27');
for (const labelDepth of [1, 2]) {
  const mixed = { ...pairList, ...computeSetId(tv27.mixedDepth), scope: { ...pairList.scope, labelDepth },
    definition: { type: 'list', entries: tv27.mixedDepth } };
  const failure = exportInlineList(bytes(mixed));
  assert.equal(failure.code, tv27.expectedFailure);
  assert.equal(failure.bytes, undefined);
}
const changedBytes = Buffer.concat([payload, Buffer.from(' ')]);
const changed = exportInlineList(bytes(external), { externalPayloads: { [manifestUri]: changedBytes } });
assert.equal(changed.code, 'ENTRIES_SHA256_MISMATCH');
assert.equal(changed.bytes, undefined);
const previous = exportInlineList(bytes(singleton('a.eth')), unicode16);
const next = exportInlineList(bytes(singleton('a.eth', '17.0.0')), unicode17);
assert.equal(next.manifest.schemaVersion, tv27.expectedVersion);
assert.equal(next.manifest.normalization.unicode, '17.0.0');
assert.equal(next.manifest.setId, previous.manifest.setId);
assert.notEqual(digest(next.bytes), digest(previous.bytes));
assert.equal(validateManifestBytes(next.bytes, unicode16).status, 'UNVERIFIED');
assert.deepEqual(exportInlineList(next.bytes, unicode17).bytes, next.bytes);

console.log('ALL CHECKS PASSED: 5 example manifests (rule-parsed 999 Club), 1 index (Stage A+B), and TV-01 through TV-27 verified.');
