# ENS Name Collections

**[Read the draft ENSIP](ensips/x.md)** · [Motivation and use cases](docs/motivation.md) · Ecosystem track · Draft v0.2.2 · Schema v1.0

How can two marketplaces tell whether their “three-digit” collections cover the same ENS names? One might include `000.eth` through `999.eth`. Another might start at `100.eth`, leaving out 100 names.

This proposal gives each finite collection a **`setId`** derived from its normalized members. A rule and an explicit list produce the same identifier when they describe the same names. Publishers can choose their own titles and ordering. Applications can compare collections without a central registry.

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
