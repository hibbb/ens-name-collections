# ENS Name Collections

**[Read the draft ENSIP](ensips/x.md)** · [Motivation and use cases](docs/motivation.md) · Ecosystem track · Draft v0.2.3 · Schema v1.0

An expiry monitor, a marketplace, and an analytics dashboard may all track the same 1,000 three-digit `.eth` names. Registrations lapse and token IDs change. How can the three applications verify that they still cover exactly the same names?

Each application can compute a `setId` from the normalized members. A rule and an explicit list yield the same identifier when they describe the same names. This lets services reuse a query scope, compare reports, and check that a migration preserved membership.

## Try it locally

Run these commands from the repository root with Node.js 18 or later. The examples require no package installation.

```sh
node reference/computeSetId.mjs 000.eth 001.eth 002.eth
node reference/computeSetId.mjs 002.eth 000.eth 001.eth 000.eth
```

Both commands return the same identifier and a count of three. The [identifier calculator](reference/computeSetId.mjs) expects names that have already been normalized under ENSIP-15.

Run the [verification suite](reference/verify-vectors.mjs) against the examples and [test vectors](test-vectors/test-vectors.json) (TV-01 through TV-17):

```sh
node reference/verify-vectors.mjs
```

## Explore the formats

| Format | What it describes | Examples |
| --- | --- | --- |
| [Collection manifest](schemas/collection.schema.json) | One finite set defined by a rule or a list | [Three-digit rule](examples/999-club.collection.json), [repeating digits](examples/3d-repeating.collection.json), [word list](examples/en-5-letter-sample.collection.json) |
| [Collection index](schemas/index.schema.json) | A catalog of manifests with optional proper-subset declarations | [Sample index](examples/sample-index.json) |

The examples illustrate the formats. Their sample URIs are placeholders.

## Integration notes

The [reference validator](reference/validateManifest.mjs) separates manifest validation from subset verification. For production use, supply ENSIP-15 normalization for the declared Unicode version, a linear-time RE2 engine for pattern rules, and ENS hash functions for any supplied derived hashes. Treat `UNVERIFIED` as an incomplete check.

Use the full 256-bit `setId` for comparisons and offers. It identifies the members of a collection. Each application decides which publishers and indexes to trust.

## Feedback

Please open an issue with a concrete example, the expected result, and any differences between implementations. Feedback on rule enumeration, external lists, and index interoperability is especially useful.
