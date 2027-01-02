---
description: A lightweight, deterministic standard for defining, identifying, and indexing finite ENS name collections.
contributors:
  - liubenben.eth
ensip:
  created: '2026-12-25'
  status: draft
track: Ecosystem
---

# ENSIP-X: ENS Name Collections

## Abstract

This ENSIP defines a lightweight, permissionless standard for identifying finite collections of ENS names across applications, data sources, and time. A manifest lists full names inline or links to a file containing them. Its deterministic identifier (`setId`) depends only on the normalized member set. An index lets applications discover and compare multiple collections.

Applications can reuse the same collection for queries and analysis as registrations, ownership, and token identifiers change. No central registry or changes to the ENS protocol are required.

## Motivation

ENS provides an open-ended namespace. Applications often need to work with a finite part of it. A name manager monitoring expirations, a marketplace querying listings, and an analyst measuring registration rates may all refer to “three-digit names.” Before they can compare results, they need to establish whether they mean the same names. Including leading zeros, for example, changes the population from 900 to 1,000 second-level `.eth` names.

Membership can precede registration. A word on a curated list may never have been registered, so even a complete history of token mints cannot reveal every name the curator wants to monitor. Starting with the full list lets applications check availability and account for every candidate, including names for which a lookup failed.

Membership can also outlast a particular token. A name can remain in the same collection through wrapping, unwrapping, expiration, re-registration, and migration between ENS versions. In ENSv2, some permission changes can generate a new token ID even when the owner stays the same. Applications need to track the same names over time while resolving the relevant assets at each observation.

Communities already share collections through rules, files, and APIs. A platform identifier has meaning within its own catalog. A file digest identifies a particular sequence of bytes. Neither alone lets independent applications verify that a generated list and a reordered CSV contain exactly the same names. Conversely, replacing one word in a dictionary can change membership without changing the title or count.

A shared identifier derived from normalized members lets services reuse a verified query scope, analysts check that reports cover the same population, and applications verify that a migration preserved membership. Publishers remain free to choose their own lists. Consumers choose their sources, observation times, and counting policies.

## Specification

The key words "MUST", "MUST NOT", "REQUIRED", "SHALL", "SHALL NOT", "SHOULD", "SHOULD NOT", "RECOMMENDED", "NOT RECOMMENDED", "MAY", and "OPTIONAL" in this document are to be interpreted as described in RFC 2119.

### 1. Membership

A collection is a finite, nonempty set of full ENS names. Token IDs MUST NOT serve as member identifiers. Publishers choose how to build it. They MUST publish every member explicitly. Readers MUST NOT infer members from the collection title, a parent name, a pattern or current registration state.

Each entry MUST be a string of at least two nonempty labels separated by ASCII dots, without whitespace. Names with different suffixes and depths MAY appear together. For example, listing `a.eth` and `b.a.eth` adds exactly two members. It makes no assertion about `c.a.eth`.

Authors may normalize names before publication. Published names MUST already satisfy `normalize(name) === name` under [ENSIP-15](https://docs.ens.domains/ensip/15/) using the declared Unicode data. Validators MUST check every entry before deduplication and MUST NOT silently correct a name, discard a failed entry or substitute a different Unicode version.

### 2. Document validation

Manifests, indexes and external arrays MUST be UTF-8 JSON without a byte order mark. Within each object, keys MUST be unique after decoding escapes. Readers MUST detect duplicates before a parser discards them. String lengths are measured in Unicode code points.

For a manifest or index, read `schemaVersion` before applying a schema. The version MUST be a string of two nonnegative decimal integers separated by a dot, without leading zeros. Missing or malformed versions are invalid. A well-formed unsupported version is unverified. Readers MUST NOT interpret it using a different version.

Version `"1.0"` objects are closed. Validators MUST reject undeclared fields and enforce the field types and bounds below, including URI and RFC 3339 date-time formats. All identifiers and SHA-256 digests are strings of `0x` followed by exactly 64 lowercase hexadecimal digits.

A validator MUST distinguish three outcomes:

* `VALID` means all required checks for the object have passed.
* `INVALID` means a violation is established, including a malformed document, an invalid member or a mismatched digest, count or identifier.
* `UNVERIFIED` means a required check could not be completed, for example because a file, version or local resource is unavailable.

Only a valid manifest establishes a verified member set. A partial result MUST NOT be used as the collection.

### 3. Collection manifest

The [manifest schema](../schemas/collection.schema.json) describes a single JSON object. These fields are required:

| Field | Meaning |
| --- | --- |
| `schemaVersion` | `"1.0"` after version selection in Section 2 |
| `name` | Display string, 1–128 characters |
| `normalization` | Object with exactly two fields. `standard` MUST equal `"ensip-15"`. `unicode` MUST be a string of three dot-separated nonnegative decimal integers without leading zeros, such as `"16.0.0"` |
| `count` | Positive integer giving the number of distinct members |
| `setId` | Membership identifier defined in Section 4 |

The manifest MUST also provide exactly one of the following:

* **Inline** — `entries`, a nonempty JSON array of full name strings.
* **External** — both `entriesUri`, a URI, and `entriesSha256`, the SHA-256 digest of the exact bytes of a file containing the same kind of array. The file MUST contain the array directly, without a wrapper.

For an external list, readers MUST verify the digest before UTF-8 decoding or JSON parsing. The digest covers the JSON file after any transport compression has been removed. A caller may supply the bytes directly. If unavailable, return `UNVERIFIED`. JSON formatting and entry order affect the byte digest. They do not affect membership.

Optional metadata consists of `slug` (1–64 lowercase ASCII letters, digits and single separating hyphens), `description` (1–280 characters), `publisher` (1–255 characters), `source`, `icon` and `homepage` (URIs), `license` (1–64 characters), `updatedAt` (date-time), `deprecated` (boolean) and `supersededBy` (another `setId`). Publishers SHOULD document the source and license. A suggested successor MUST NOT point to the same set and does not imply deprecation or change membership.

In manifests and indexes, `publisher` is for display only. Even an ENS name in this field provides no proof of control. `updatedAt` records the document update time. For historical collections, publishers SHOULD document the data source, inclusion criteria and snapshot cutoff (such as a chain and block number) in `description` or in material linked by `source`.

### 4. Deterministic identifier

The canonical identifier `setId` of any finite collection is derived exclusively from its normalized, deduplicated member set using **SHA-256 (FIPS 180-4)**:

1. Let `E` be the set of UTF-8 byte sequences of all normalized full names in the collection.
2. Deduplicate `E` by exact byte equality.
3. Sort `E` in strictly ascending **unsigned UTF-8 byte order** (locale-independent).
4. Compute:
   ```text
   digest = SHA256(
     UTF8("ENS-NAME-COLLECTION-V1\n") ||
     CONCAT_FOR_EACH(e in sorted_E)( UINT32_BE(len(e)) || e )
   )
   setId = "0x" + lowercase_hex(digest)
   ```
5. `count` MUST equal the number of unique entries `|E|`.

The tag ends with a single line feed (byte `0x0a`). Each length is the number of UTF-8 bytes encoded as an unsigned four-byte big-endian integer. A name exceeding 2³² − 1 bytes cannot be encoded and MUST be rejected. There are no separators between length-prefixed entries. Readers MUST recompute and compare both `count` and the full `setId`. Neither field is an input to the digest.

Changing entry order, repeating entries, editing display metadata or moving a list to external storage preserves its identity. A change to the member set requires a new identifier. Publishers SHOULD retain earlier snapshots when historical comparisons matter. A file digest identifies the serialized bytes. A `setId` identifies the members and cannot recover their names.

### 5. Optional index

An [index](../schemas/index.schema.json) lets applications discover manifests. Validating a single manifest does not require an index.

* An index MUST have `schemaVersion`, `name` and `updatedAt` as defined above, and a `collections` array. It MAY have `publisher`.
* Each item MUST have `setId`, `name`, `count` and a `manifestUri` URI. It MAY have `slug`, `manifestSha256` and `tags` (up to eight unique strings of 1–32 characters each). Field constraints are the same as for manifests. A `setId` MUST occur at most once per index.
* A valid catalog alone does not verify its references. Before relying on an item, a reader MUST check any `manifestSha256` against the raw manifest bytes before parsing, validate the manifest, and match its verified `setId` and `count` to the item. A mismatch or invalid manifest invalidates that reference. An unavailable or unverified manifest leaves the reference unverified. Other references remain independent.

Applications MUST compare the full 256-bit identifier and MUST NOT merge sets with different identifiers. They MAY reuse verified membership across sources with the same identifier. Publisher claims, licenses and trust decisions remain source-specific. Identical titles or slugs do not establish identity.

## Rationale

**Publish the result once.** A developer can generate the 1,000 three-digit names locally. A historical collection may require event reconstruction and a dictionary may require editorial decisions. All three can share the same verification procedure. Publishing the names costs more bytes for regular sets, but readers can inspect and cache a snapshot without executing publisher logic. A list need not reveal the rule that produced it.

**Keep the count.** A catalog can show collection size before a download. Checking the distinct count detects an incorrect summary. Replacing a member can preserve the count, so only comparing counts is insufficient.

**Derive relationships locally.** A reader can extract suffixes and depths, derive ENS hashes when resolving assets, and compare two verified lists for inclusion. For a three-digit collection, an application can independently generate its expected names and compare identifiers. This also checks a claim that a title alone cannot establish.

**Keep presentation flexible.** Applications can store colors, banners and classifications outside the closed manifest, keyed by the full `setId`. Publisher-specific claims and endorsements also need source attribution.

**Use a fixed encoding.** JSON canonicalization (RFC 8785) preserves array order. Membership requires deduplication and byte sorting, while file integrity requires the original bytes before parsing. Length prefixes make the byte sequence unambiguous. Web Crypto and many standard libraries provide SHA-256. Applications still use ENS hashing conventions for individual names. Sorting and deduplication require storage, while the final digest can be streamed.

### Relationship to existing ENSIPs

ENSIP-15 specifies normalization of individual names. This proposal identifies a set of those names. ENSIP-27 describes individual nodes. Publishing a URI through ENSIP-7 or ENSIP-5, recording data through ENSIP-24 or attesting to a text record under the proposed [ENSIP-29](https://github.com/ensdomains/ensips/pull/85) remains optional. The [ENS Package Manifest proposal](https://github.com/ensdomains/ensips/pull/80) describes software packages and files.

## Backwards Compatibility

No changes to ENS contracts, registries or resolvers are required. Applications resolve current ownership, permissions and token IDs separately. Project releases, document versions, normalization data and the V1 membership encoding serve different purposes. Identical normalized member bytes under this encoding retain the same identifier. A future change to the membership encoding MUST use a different domain tag. A new document version alone does not require a new tag. Future storage formats can preserve identifiers by reconstructing the same member set and applying the V1 encoding.

If ENSIP-15 changes normalization semantics within a Unicode version, a future document version should distinguish the revised rules explicitly. Readers MUST NOT silently substitute different rules. If readers cannot identify or obtain the required rules, the result is `UNVERIFIED`.

## Security Considerations

* A verified list can still omit qualifying names. For a historical collection, check the source, cutoff and inclusion criteria independently. Authenticate sources independently, compare full identifiers against trusted expectations, and check asset eligibility separately. A mutable URI, slug or truncated identifier is insufficient.
* Treat every URI as untrusted, even in a valid document. Applications MUST allow only schemes appropriate to each use. Never open `javascript:` or `file:` links from a document. Restrict image types and decoded sizes and prevent active content from executing. Server-side fetchers SHOULD block local and private network destinations and disable redirects or recheck every destination. If policy prevents obtaining required bytes, the affected manifest or reference remains `UNVERIFIED`.
* Readers MUST bound bytes, array lengths, total work and memory, and return `UNVERIFIED` if a local limit prevents verification. Never allocate solely from a declared count.
* Normalized names can still look alike. Display full names and distinguish membership from control of a parent or child name.

## Appendix A: Examples

### Inline list with mixed depths and suffixes

```json
{
  "schemaVersion": "1.0",
  "name": "Mixed names",
  "normalization": {
    "standard": "ensip-15",
    "unicode": "16.0.0"
  },
  "count": 3,
  "setId": "0x80ef4f3bf551b28631d47def1f9b0cd2b61ee5c47a35e71d644e9b67485a1758",
  "entries": [
    "a.eth",
    "b.a.eth",
    "example.xyz"
  ]
}
```

### External list

The example URI is illustrative. The file contains the compact JSON array from `000.eth` through `999.eth` in order, followed by one line feed. The digest covers that final byte.

```json
{
  "schemaVersion": "1.0",
  "setId": "0x06c904b2ede24bd826ce683baf10d28283643d3f3380288e3026038f7a098457",
  "name": "999 Club",
  "slug": "999-club",
  "description": "All 1,000 three-digit ASCII numeric .eth second-level names (000.eth through 999.eth).",
  "count": 1000,
  "normalization": {
    "standard": "ensip-15",
    "unicode": "16.0.0"
  },
  "entriesUri": "https://example.org/999-club.entries.json",
  "entriesSha256": "0xb1e4271138c63512355f269e86ffe9b47b912d44d0e57a4ca8637b480b705831"
}
```

### Optional catalog

```json
{
  "schemaVersion": "1.0",
  "name": "Community Sample Collection Index",
  "publisher": "example.eth",
  "updatedAt": "2026-12-25T00:00:00Z",
  "collections": [
    {
      "setId": "0x06c904b2ede24bd826ce683baf10d28283643d3f3380288e3026038f7a098457",
      "name": "999 Club",
      "slug": "999-club",
      "count": 1000,
      "manifestUri": "https://example.org/999-club.collection.json",
      "tags": [
        "numeric",
        "3-char"
      ],
      "manifestSha256": "0x4d5e0cc6bf495057fa8007570cf073c4319a9b1ae3e0986a7a46ad56d680388c"
    }
  ]
}
```

## Copyright

Copyright and related rights waived via [CC0](https://creativecommons.org/publicdomain/zero/1.0/).
