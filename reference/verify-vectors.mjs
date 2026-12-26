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
  resolvedEntries: {
    [club999Val.setId]: club999Val.entries,
    [rep3Val.setId]: rep3Val.entries,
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
const tv09WithNorm = validateManifest(tv09.inputManifest, {
  normalize: (s) => s, // mock identity normalizer for pre-verified fixture
});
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

console.log('ALL CHECKS PASSED: 3 example manifests (rule-parsed 999 Club), 1 index (Stage A+B), and TV-01 through TV-17 verified.');
