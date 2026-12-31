# ENS Name Collections

**[Read the draft ENSIP](ensips/x.md)** · [Motivation and use cases](docs/motivation.md) · Ecosystem track · Draft v0.2.4 · Schema v1.0

An expiry monitor, a marketplace, and an analytics dashboard may all track the same 1,000 three-digit `.eth` names. Registrations lapse and token IDs change. How can the three applications verify that they still cover exactly the same names?

Each application can compute a `setId` from the normalized members. A rule and an explicit list yield the same identifier when they describe the same names. This lets services reuse a query scope, compare reports, and check that a migration preserved membership.

## Try it locally

Run these commands from the repository root with Node.js 18 or later. The two calculator commands require no package installation.

```sh
node reference/computeSetId.mjs 000.eth 001.eth 002.eth
node reference/computeSetId.mjs 002.eth 000.eth 001.eth 000.eth
```

Both commands return the same identifier and a count of three. The [identifier calculator](reference/computeSetId.mjs) expects names that have already been normalized under ENSIP-15.

Run the [verification suite](reference/verify-vectors.mjs) against the examples and [test vectors](test-vectors/test-vectors.json) (TV-01 through TV-27):

```sh
npm ci --ignore-scripts
npm test
```

## Explore the formats

| Format | What it describes | Examples |
| --- | --- | --- |
| [Collection manifest](schemas/collection.schema.json) | One finite set defined by a rule or a list | [Three-digit rule](examples/999-club.collection.json), [repeating digits](examples/3d-repeating.collection.json), [word list](examples/en-5-letter-sample.collection.json) |
| [Collection index](schemas/index.schema.json) | A catalog of manifests with optional proper-subset declarations | [Sample index](examples/sample-index.json) |

The examples illustrate the formats. Their sample URIs are placeholders.

## Verify one list

The [minimal list](examples/binary-pairs.list.json) and [simple rule](examples/binary-pairs.rule.json) use only required fields and identify the same four names. After installing the dependencies, run this from the repository root.

```sh
node --input-type=module <<'JS'
import { readFileSync } from 'node:fs';
import { exportInlineList, validateManifestBytes } from './reference/validateManifest.mjs';
const list = readFileSync('examples/binary-pairs.list.json');
const rule = readFileSync('examples/binary-pairs.rule.json');
const result = validateManifestBytes(list, { inlineOnly: true });
const exported = exportInlineList(rule);
if (result.status !== 'VALID' || exported.status !== 'VALID' ||
    result.setId !== exported.manifest.setId) throw Error('Verification failed');
console.log(result.count, result.setId);
JS
```

`inlineOnly: true` restricts verification to inline string lists. Publishers can use `exportInlineList(bytes, options)` to verify a source and export a checked list. Use the returned `bytes` only on `VALID`. Source and license are preserved. Recompute any manifest digest and update the index type and URI when switching representations. Keep one item per ID in each index. Set `verifySubsets: false` to defer inclusion checks while retaining Stage A.

Local defaults are 32 MiB per input (`maxBytes`), 2 million items per list (`maxEntries`), 1,000 items per index (`maxCollections`), 2 million candidates per rule (`maxCandidates`) and 256 characters per generated label (`maxLabelLength`, recursion ceiling 1,024). These limits stay local. Callers should also bound download size and total work across documents.

## Compatibility

This working draft builds on v0.2.3 and retains schema 1.0 and V1 identity encoding. Older validators rejected unsupported versions. A well-formed unsupported version now yields `UNVERIFIED` (`UNSUPPORTED_SCHEMA_VERSION`). A malformed or missing version yields `INVALID` (`INVALID_SCHEMA_VERSION`). Neither can produce an export. Unknown fields in closed 1.0 objects remain invalid. Check the status before using members.

Before release, replay historical inputs and document changes in acceptance, membership or ID. Test exported 1.0 lists with the intended reader, including its Unicode capabilities. See [compatibility rules](ensips/x.md#backwards-compatibility).

## Integration notes

The [reference validator](reference/validateManifest.mjs) uses the two JSON Schemas with format checks. Pass original UTF-8 bytes to `validateManifestBytes` or `validateIndexBytes`. The object APIs assume strict parsing has already rejected duplicate keys. Supply a trusted ENSIP-15 `normalize` function with exactly one matching `supportedUnicodeVersions` entry. The built-in check covers only a restricted ASCII subset for Unicode 16.0.0. Pattern rules and supplied derived hashes still require RE2 and ENS hash helpers.

For index verification, pass `manifestPayloads` keyed by manifest URI with raw byte values. Inspect `manifestStatuses` for each reference separately from catalog validity. Bare `resolvedEntries` arrays no longer establish inclusion. Treat `UNVERIFIED` as incomplete.

Use the full 256-bit `setId` for comparisons and offers. It identifies the members of a collection. Each application decides which publishers and indexes to trust.

## Feedback

Please open an issue with a concrete example, the expected result, and any differences between implementations. Feedback on rule enumeration, external lists, and index interoperability is especially useful.
