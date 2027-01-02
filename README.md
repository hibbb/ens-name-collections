# ENS Name Collections

**[Read the draft ENSIP](ensips/x.md)** · [Motivation and use cases](docs/motivation.md) · Ecosystem track · Draft v0.3.1 · Schema 1.0

An expiry monitor, a marketplace and an analytics dashboard may all track the same 1,000 three-digit `.eth` names. Registrations lapse and token IDs change. How can the three applications verify that they still cover exactly the same names?

Each publisher shares the complete list. Readers verify it and compute a shared identifier, `setId`, from the normalized members. Reordering the names leaves the identifier unchanged. Replacing just one member changes it, even when the title and count stay the same.

## Try it locally

Run these commands from the repository root with Node.js 18 or later. The [calculator](reference/computeSetId.mjs) expects already normalized names and needs no packages. Both commands return the same identifier and a count of three.

```sh
node reference/computeSetId.mjs 000.eth 001.eth 002.eth
node reference/computeSetId.mjs 002.eth 000.eth 001.eth 000.eth
```

The [publisher example](reference/generate.mjs) reproduces the 999 Club file byte for byte. Publishers can also use a historical snapshot or a curated dictionary. The reader verifies the resulting names in every case.

```sh
node reference/generate.mjs 3 | cmp - examples/999-club.entries.json
npm ci --ignore-scripts
npm test
```

The [verification suite](reference/verify-vectors.mjs) checks the [test vectors](test-vectors/test-vectors.json), example files and JSON in the proposal without network requests.

For an independent check of the V1 encoding, run `python3 reference/verify_set_id.py` with Python 3.8 or later. The [standard-library script](reference/verify_set_id.py) checks external file digests and recomputes counts and identifiers for positive fixtures, including a case where UTF-16 sorting gives the wrong order. It assumes normalized inputs and skips negative and unverified cases.

## Choose how to share the names

A [manifest](schemas/collection.schema.json) declares the name, schema version, normalization data, unique count and full identifier. Supply exactly one member source.

| Source | Fields | Examples |
| --- | --- | --- |
| Inline | `entries`, an array of full name strings | [Minimal list](examples/binary-pairs.list.json), [mixed depths and suffixes](examples/mixed.collection.json), [word list](examples/en-5-letter-sample.collection.json) |
| External | `entriesUri` and `entriesSha256` for a file containing the same kind of array | [999 Club manifest](examples/999-club.collection.json) and [its list](examples/999-club.entries.json) |

An optional [index](schemas/index.schema.json) groups references for discovery. For example, the [sample index](examples/sample-index.json) includes both the 999 Club and [repeating digits](examples/3d-repeating.collection.json). An application can check inclusion by comparing the two verified lists. Example URIs are placeholders.

## Verify a manifest

After installing dependencies, try this offline example with a version-specific ENSIP-15 normalizer.

```sh
node --input-type=module <<'JS'
import { readFileSync } from 'node:fs';
import { ens_normalize } from 'norm16';
import { validateManifestBytes } from './reference/validateManifest.mjs';
const result = validateManifestBytes(readFileSync('examples/999-club.collection.json'), {
  normalizers: { '16.0.0': ens_normalize },
  externalPayloads: {
    'https://example.org/999-club.entries.json': readFileSync('examples/999-club.entries.json')
  }
});
if (result.status !== 'VALID') throw Error(result.code);
console.log(result.count, result.setId, result.entries[0]);
JS
```

## Integration notes

- Use `validateManifestBytes` for untrusted input. The standalone `computeSetId` calculator assumes valid, normalized full names and cannot establish manifest validity.
- Treat URIs as untrusted even after validation. Allow schemes by purpose, limit image content and size, and check network destinations and redirects before fetching. If required bytes are unavailable, leave the affected manifest or reference unverified.
- Supply original UTF-8 JSON bytes as `Uint8Array` or Node.js `Buffer` to [the validator](reference/validateManifest.mjs). Object entry points assume strict parsing has already rejected duplicate keys. A file digest covers the JSON bytes, including any final newline.
- For mixed Unicode versions, pass trusted functions in `normalizers: { '16.0.0': normalize16, '17.0.0': normalize17 }`. The table takes precedence. A single `normalize` callback requires one matching `supportedUnicodeVersions` entry. The built-in check covers only a restricted ASCII subset for Unicode 16.0.0.
- Use the sorted, deduplicated `entries` only on `VALID`. An unsupported version, missing file or exceeded budget yields `UNVERIFIED`. Malformed input, unnormalized members and mismatches yield `INVALID`. Unknown fields are invalid in this draft. Earlier experimental formats are outside its scope.
- For `validateIndexBytes`, key `manifestPayloads` and `externalPayloads` by their respective URIs. Check the catalog status first, then inspect `manifestStatuses[setId]` for each reference. Missing manifest bytes leave that reference unverified even when the catalog is valid.
- The validator never fetches files. Local defaults are 32 MiB per file (`maxBytes`), 2 million entries per list before deduplication (`maxEntries`) and 1,000 items per index (`maxCollections`). Bound downloads and total work across documents separately.
- Compare the full `setId`. A verified list establishes membership. Check publisher trust, category completeness and the current state of any asset separately.

## Changes from v0.3.0

Draft v0.3.1 keeps the proposed schema version `1.0` and the V1 membership encoding. It rejects leading zeros in any component of `normalization.unicode` and empty strings in `description`, `license`, either `publisher` field or individual tags. Omit unused fields and remove empty tags. Confirm the intended Unicode version before republishing. These metadata edits preserve `setId` for unchanged members, but indexes that pin `manifestSha256` need the updated file digest.

## Feedback

Please open an issue with a concrete collection, the expected result and any differences between implementations. Reports from independent readers are especially useful.
