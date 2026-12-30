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

This ENSIP defines a lightweight, permissionless standard for identifying finite collections of ENS names across applications, data sources, and time. A manifest describes a collection by a rule or an explicit list. Its deterministic identifier (`setId`) depends only on the normalized member set. An index lets applications discover and compare multiple collections.

Applications can reuse the same collection for queries and analysis as registrations, ownership, and token identifiers change. No central registry or changes to the ENS protocol are required.

## Motivation

ENS provides an open-ended namespace. Applications often need to work with a finite part of it. A name manager monitoring expirations, a marketplace querying listings, and an analyst measuring registration rates may all refer to “three-digit names.” Before they can compare results, they need to establish whether they mean the same names. Including leading zeros, for example, changes the population from 900 to 1,000 second-level `.eth` names.

Membership can precede registration. A word on a curated list may never have been registered, so even a complete history of token mints cannot reveal every name the curator wants to monitor. Starting with the full list lets applications check availability and account for every candidate, including names for which a lookup failed.

Membership can also outlast a particular token. A name can remain in the same collection through wrapping, unwrapping, expiration, re-registration, and migration between ENS versions. In ENSv2, some permission changes can generate a new token ID even when the owner stays the same. Applications need to track the same names over time while resolving the relevant assets at each observation.

Communities already share collections through rules, files, and APIs. A platform identifier has meaning within its own catalog. A file digest identifies a particular sequence of bytes. Neither alone lets independent applications verify that a generated list and a reordered CSV contain exactly the same names. Conversely, replacing one word in a dictionary can change membership without changing the title or count.

A shared identifier derived from normalized members lets services reuse a verified query scope, analysts check that reports cover the same population, and applications verify that a migration preserved membership. Publishers remain free to choose their own lists. Consumers choose their sources, observation times, and counting policies.

## Specification

The key words "MUST", "MUST NOT", "REQUIRED", "SHALL", "SHALL NOT", "SHOULD", "SHOULD NOT", "RECOMMENDED", "NOT RECOMMENDED", "MAY", and "OPTIONAL" in this document are to be interpreted as described in RFC 2119.

### 1. Scope and Design Principles

* This specification applies exclusively to **finite** collections of valid ENSIP-15 normalized domain names.
* Runtime state filters (e.g., "currently registered names" or "names expiring within 30 days") and open-ended/infinite sets are out of scope.
* This specification is neutral and permissionless. Applications choose which collection manifests and index sources to trust.
* **Three Core Principles**:
  1. Collection identity is determined strictly by its normalized member set (`setId`).
  2. Collection definitions are chosen freely by publishers.
  3. Collection trust is decided independently by consumers.

### 2. Canonical Entry Normalization and Validation States

#### Authoring Time vs. Validation Time

* **Authoring / Generation Time**: Tools constructing a manifest MAY apply ENSIP-15 normalization (for example, converting `APPLE.eth` to `apple.eth`) and deduplicate entries before computing `setId` and publishing the manifest.
* **Published Manifest Validation Time**: Published manifests MUST contain only already-normalized entries. Every entry `name` in a published collection (and in `exclude`) MUST satisfy:
  1. `normalize(name) === name` under **ENSIP-15** at the exact Unicode version declared in `normalization.unicode`.
  2. No leading or trailing whitespace, and syntactically valid with at least one `.` label separator.
  3. Compliance with `scope.tlds` (exact match on the rightmost label) and `scope.labelDepth` (number of labels preceding the TLD; e.g., `000.eth` has `labelDepth = 1`, `a.b.eth` has `labelDepth = 2`).

If any entry in a published manifest fails normalization or scope checks, validators MUST return `INVALID`.

#### Validator Outcome States

To avoid falsely rejecting valid manifests due to local environment constraints, validators MUST distinguish three outcomes:

* `VALID`: The manifest conforms to schema, all entries are normalized and in scope, and all derived fields (`setId`, `count`, `entriesSha256`, `labelhash`, `namehash`) match recomputed values.
* `INVALID`: A structural violation, normalization error, scope violation, rule constraint error, empty resulting set, or derived-field mismatch occurred.
* `UNVERIFIED`: The validator could not complete verification due to local limitations (e.g., unsupported `normalization.unicode` version, missing linear-time RE2 engine when `re2Pattern` is present, unreachable `entriesUri`, or candidate space exceeding the validator's local `maxCandidates` resource limit).

### 3. Deterministic Collection Identifier (`setId`)

The canonical identifier `setId` of any finite collection is derived exclusively from its normalized, deduplicated member set using **SHA-256 (FIPS 180-4)**:

1. Let `E` be the set of UTF-8 byte sequences of all normalized `name` strings in the collection.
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

Two independent parties computing `setId` over identical member sets MUST produce the exact same 66-character `setId`, regardless of collection display name, slug, definition mode (`rule` vs. `list`), or input ordering. Changing, adding, or removing any single entry produces a different `setId`.

### 4. Single Collection Manifest (`schemaVersion: "1.0"`)

A collection manifest is a UTF-8 JSON object conforming to [`collection.schema.json`](../schemas/collection.schema.json).

#### Required Core Fields

* `schemaVersion` (string): MUST be `"1.0"`.
* `setId` (string): MUST match `^0x[0-9a-f]{64}$` and equal the recomputed `setId`.
* `name` (string): Human-readable display name (1–128 characters).
* `count` (integer): Exact unique entry count (`>= 1`).
* `normalization` (object): `{ "standard": "ensip-15", "unicode": "<semver>" }`.
* `scope` (object): `{ "tlds": string[], "labelDepth": integer }`.
  * Each entry in `scope.tlds` MUST be a unique, already-normalized single label (no `.` separator, lowercase per ENSIP-15).
  * For `type: "rule"` in v1.0, `scope.labelDepth` MUST equal `1`.
  * For `type: "list"` in v1.0, `scope.labelDepth` MUST be an integer from `1` through `8`.
* `definition` (object): Exactly one of **Rule Mode** or **List Mode**:

##### Rule Mode (`type: "rule"`) — Deterministic Enumeration

Rule mode in v1.0 is deliberately constrained to guarantee that any two independent implementations enumerate the exact same finite set:

* `labelConstraints` (object, REQUIRED):
  * `alphabet` (string, REQUIRED): Non-empty subset of ASCII lowercase letters and digits (`^[a-z0-9]+$`, length 1–36) with **no duplicate characters**. Character ordering inside `alphabet` does NOT affect the resulting `setId`.
  * `minLength` (integer, REQUIRED): Minimum label length (`>= 1`).
  * `maxLength` (integer, REQUIRED): Maximum label length (`>= minLength`).
  * `re2Pattern` (string, OPTIONAL): RE2-compatible non-backtracking regular expression using default case-sensitive, single-line semantics; inline mode flags (e.g., `(?i)`, `(?m)`, `(?s)`) MUST NOT be used. Validators MUST evaluate it as a **full-label match** by internally anchoring it as `^(?:pattern)$` against each candidate label. *(Open for community feedback: implementers are encouraged to weigh in on whether `re2Pattern` should be trimmed from v1.0 to avoid requiring RE2 dependencies, routing complex pattern sets to List Mode instead.)*
  * `palindrome` (boolean, OPTIONAL): If `true`, retains only labels equal to their exact reverse.
  * `exclude` (string[], OPTIONAL): Array of unique, already-normalized full domain names within `scope` to remove after enumeration. Valid, normalized, in-scope entries that do not match the rule's generated set are harmless no-ops.

Non-ASCII scripts, Emoji, hyphenated labels, and multi-label subdomains (`labelDepth > 1`) MUST use **List Mode** in v1.0. Because v1.0 rule labels are strictly ASCII `[a-z0-9]`, `lengthUnit` is omitted (1 character = 1 code point = 1 grapheme = 1 UTF-8 byte).

Validators MUST execute rule enumeration in the following exact pipeline:

1. Validate `scope.labelDepth === 1`, unique non-empty `scope.tlds`, unique non-empty `alphabet` within `[a-z0-9]`, and `1 <= minLength <= maxLength`.
2. Compute theoretical candidate space `|tlds| * sum_{L=minLength}^{maxLength} |alphabet|^L`. If this exceeds the validator's local `maxCandidates` budget, return `UNVERIFIED`.
3. Enumerate every string over `alphabet` for each length `L` in `[minLength, maxLength]`.
4. If `palindrome === true`, filter to labels where `label === reverse(label)`.
5. If `re2Pattern` is present, filter to full-label matches using a linear-time RE2 engine (if unavailable, return `UNVERIFIED`).
6. Combine each surviving `label` with each `tld` in `scope.tlds` as `${label}.${tld}`.
7. Verify ENSIP-15 normalization under `normalization.unicode` (if the declared Unicode version is unsupported locally, return `UNVERIFIED`).
8. Validate and remove any entries listed in `exclude` (each MUST be normalized and in scope).
9. If the resulting set is empty (`count === 0`), return `INVALID`.
10. Deduplicate, sort by unsigned UTF-8 byte order, compute `count` and `setId`, and verify against manifest fields.

##### List Mode (`type: "list"`) — Inline or External JSON Array

List mode MUST provide **strictly one** of the following mutually exclusive sources:

* Inline `entries` (non-empty array), **OR**
* Immutable `entriesUri` paired with `entriesSha256`.

Supplying both `entries` and either `entriesUri` or `entriesSha256` MUST be rejected as `INVALID`.

* **External Payload Format**: The resource fetched from `entriesUri` MUST be a **UTF-8 (no BOM) non-empty JSON array** using the exact same item schema as inline `entries`.
* **Raw-Byte Hashing**: `entriesSha256` (`0x`-prefixed lowercase hex) MUST equal the SHA-256 digest of the **raw fetched payload bytes** prior to UTF-8 decoding or JSON parsing.
* **Item Schema**: Each element in `entries` is either a normalized `name` string or an object `{ "name": string, "labelhash"?: hex32, "namehash"?: hex32 }`.
* **Distinct Hash Semantics**:
  * `entriesSha256` binds the exact raw bytes of the external JSON array file (including whitespace and ordering).
  * `setId` binds only the normalized, deduplicated, sorted member set (independent of formatting, ordering, or mode).
  * `manifestSha256` (in Index files) binds the exact raw bytes of the manifest JSON file.

#### Optional Fields

* `slug` (string): URL-safe lowercase hyphenated hint; NOT guaranteed globally unique.
* `description` (string): Short plain-text summary (recommended `<= 280` characters).
* `source` (URI) & `license` (SPDX string): Strongly RECOMMENDED for `list` collections.
* `publisher` (string): Maintainer ENS name.
* `icon` / `homepage` (URI): Compatible with ENSIP-12 URI schemes for `icon`.
* `updatedAt` (RFC 3339 timestamp).
* `deprecated` (boolean) & `supersededBy` (`setId`): `supersededBy` MUST NOT equal the manifest's own `setId`.

### 5. Single Source of Truth (SSoT) & Identifier Usage

* Within any entry object, `name` is the sole authoritative field. Optional `labelhash` (`keccak256(utf8(leftmostLabel))`) and `namehash` (ENSIP-1) are derived convenience fields. Validators MUST recompute and verify any provided derived fields (`setId`, `count`, `entriesSha256`, `labelhash`, `namehash`); on any mismatch, validators MUST return `INVALID` (fail-closed).
* Token IDs from ENSv1 (`BaseRegistrarImplementation` / `NameWrapper`) and ENSv2 registries MUST NOT be used as canonical collection entry identifiers.
* Applications MUST use the full 256-bit `setId` for database deduplication, cross-source merging, collection bids/offers, and cryptographic integrity checks.
* Truncated prefixes of `setId` or `namehash` (e.g., 8–16 hex characters) MUST NOT be used as global primary keys, offer identifiers, or security-sensitive references; they MAY only be used as non-authoritative display hints or URL disambiguators.

### 6. Multi-Collection Index (`schemaVersion: "1.0"`)

A collection index is a JSON catalog referencing multiple manifests. Its structure is defined in [`index.schema.json`](../schemas/index.schema.json). Validators MUST also check the semantic constraints below, including uniqueness by `setId`.

* **Required**: `schemaVersion` (`"1.0"`), `name`, `updatedAt`, `collections[]`.
* Each entry in `collections[]` MUST include `setId`, `name`, `type` (`"rule"` | `"list"`), `count`, and `manifestUri`. Within any **single** index document, `setId` values MUST be unique (duplicate `setId` entries MUST be rejected as `INVALID`).
* Each entry MAY include `slug`, `manifestSha256`, `tags` (max 8 short labels), and `subsetOf` (array of parent `setId`s).
* **Aggregation Rules**: When ingesting **multiple** indexes, entries sharing the same `setId` represent the identical member set and MAY be merged. Entries sharing a `name` or `slug` with differing `setId` values MUST be treated as distinct collections and MUST NOT be silently merged.

#### `subsetOf` Proper-Subset Semantics and Two-Stage Verification

`subsetOf` is a publisher-declared assertion that the collection is a **proper subset** (`A ⊂ B`, meaning `A !== B` and `count(A) < count(B)`) of each referenced parent `setId`. Indexes MUST NOT include a public `subsetVerified` field; verification state is tracked strictly locally by consumers:

* `DECLARED`: Relation listed by publisher; verification not yet attempted.
* `VERIFIED`: Stage A structural checks passed AND Stage B confirmed every member of `A` exists in `B` (`A ⊂ B`).
* `INVALID`: Self-reference, cycle (including after merging multiple indexes), `count(A) >= count(B)` when parent is known, or Stage B discovered a member of `A` missing from `B`.
* `UNAVAILABLE`: The parent `setId` is not present in the current index or its manifest could not be loaded/verified locally.

**Two-Stage Verification**:
1. **Stage A (Structural)**: Check `setId` format, array uniqueness, no self-reference, cycle detection across the index (and again after merging multiple indexes), and `count(A) < count(B)` whenever parent `B` is available in the index. If parent `B` is absent from a lightweight or cross-referencing index, mark the relation `UNAVAILABLE` (with a warning) rather than rejecting the index or child collection.
2. **Stage B (On-Demand Inclusion)**: When both manifests are resolved and `VALID`, confirm `count(A) < count(B)` and every normalized entry of `A` is a member of `B`.

An `INVALID` or `UNAVAILABLE` `subsetOf` relation MUST NOT invalidate an otherwise `VALID` individual collection manifest.

### 7. Optional On-Chain Anchoring and Attestation

Publishers MAY optionally anchor a manifest or index URI on an ENS name via ENSIP-7 (`contenthash`) or ENSIP-5 (`text`), or store the raw 32-byte `setId` via ENSIP-24 (`data`). For a URI published in a text record, third parties MAY attest to that record using the proposed [ENSIP-29](https://github.com/ensdomains/ensips/pull/85), currently under review. Applications independently determine which publishers or attesters to trust.

## Rationale

* **Explicit `alphabet` + `labelDepth = 1` in Rule Mode**: Converts rule definitions from membership tests into unambiguous, finite, cross-language enumerations without complex constraint solvers. More expressive sets remain fully supported via List Mode.
* **SHA-256 over Keccak-256 for `setId`**: SHA-256 is built into browsers (Web Crypto), Node.js, Python, Go, Rust, and content-addressing tooling without extra dependencies, while remaining accessible on-chain via EVM precompile `0x02`. Keccak-256 remains reserved for ENS-native `labelhash` and `namehash`.
* **Length-Prefixed Flat Hash over Mandatory Merkle Tree**: Flat streaming SHA-256 requires O(1) memory, avoids tree-layout bikeshedding, and covers all off-chain alignment use cases. On-chain proof consumers may build a Merkle tree externally over the same canonically sorted byte sequence.
* **RE2-Only Regex**: Prohibiting backtracking prevents ReDoS attacks when clients ingest third-party manifests.
* **No Hardcoded Collections**: Keeping specific community clubs out of the normative specification preserves ENS DAO neutrality and avoids copyright issues with curated wordlists.

### Relationship to Existing ENSIPs

ENSIP-15 defines how to normalize individual names. This proposal uses those names to identify a set. ENSIP-27 describes individual nodes. ENSIP-7 and ENSIP-24 provide ways to publish or store data, and the proposed [ENSIP-29](https://github.com/ensdomains/ensips/pull/85) concerns attestations about text records. The [ENS Package Manifest proposal](https://github.com/ensdomains/ensips/pull/80) describes software packages and their files. None of these mechanisms specifies how to compare the membership of two independently published name collections.

## Backwards Compatibility

This ENSIP introduces no breaking changes to existing ENS contracts, resolvers, or ENSIPs. Anchoring collections on normalized domain names rather than contract-specific `tokenId`s ensures seamless compatibility across ENSv1 unwrapped `.eth` names (`uint256(labelhash)`), ENSv1 `NameWrapper` (`uint256(namehash)`), DNS names (ENSIP-17), and ENSv2 hierarchical `PermissionedRegistry` deployments.

## Security Considerations

* **Silent Tampering / Offer Rugging**: Marketplaces supporting collection offers MUST bind offers to the full 256-bit `setId`, never to a mutable URL or `slug`.
* **Truncation Collisions**: Per the birthday bound, an 8-hex-character (32-bit) prefix yields a ~1.16% collision probability at 10,000 items and ~68.8% at 100,000 items. Applications MUST NOT rely on truncated hashes for uniqueness.
* **Unicode Confusables**: Rejecting unnormalized entries at validation time and restricting v1.0 rule mode to explicit ASCII `[a-z0-9]` prevents lookalike digits (e.g., Arabic-Indic digits) or zero-width characters from infiltrating ASCII sets.
* **ReDoS & Resource Exhaustion**: Validators MUST use linear-time regex engines (RE2 semantics) and enforce sensible local limits on `maxCandidates`, `entries` download size, and UTF-8 JSON parsing (rejecting BOM).
* **Dataset Copyright**: Manifest authors bear sole responsibility for ensuring referenced wordlists comply with applicable licenses.

## Appendix A: Informative Examples

### Example 1: Rule-Based Collection (`999 Club`, 1,000 entries)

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
  "scope": {
    "tlds": ["eth"],
    "labelDepth": 1
  },
  "definition": {
    "type": "rule",
    "labelConstraints": {
      "alphabet": "0123456789",
      "minLength": 3,
      "maxLength": 3
    }
  }
}
```

### Example 2: List-Based Snapshot Collection (Illustrative 5-Word Placeholder)

```json
{
  "schemaVersion": "1.0",
  "setId": "0xe77424b93db877b70fca8e7c56aa0b88bdb8c1a5a8d15fa4b0a3455697b36476",
  "name": "English 5-Letter Words (Illustrative Snapshot)",
  "slug": "en-5-letter-sample",
  "description": "Illustrative 5-entry snapshot demonstrating list mode and license metadata.",
  "count": 5,
  "normalization": {
    "standard": "ensip-15",
    "unicode": "16.0.0"
  },
  "scope": {
    "tlds": ["eth"],
    "labelDepth": 1
  },
  "definition": {
    "type": "list",
    "entries": [
      "apple.eth",
      "brain.eth",
      "chain.eth",
      "dream.eth",
      "world.eth"
    ]
  },
  "source": "https://example.org/wordlists/en-5-sample.txt",
  "license": "CC0-1.0",
  "updatedAt": "2026-12-25T00:00:00Z"
}
```

### Example 3: Multi-Collection Index (Including Proper-Subset Relationship)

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
      "type": "rule",
      "count": 1000,
      "manifestUri": "ipfs://bafybeigexample999manifest",
      "tags": ["numeric", "3-char"]
    },
    {
      "setId": "0xb7e100dd4571b1588952daf335c56abab18a1ddd5a108a3023baf840f27fb78b",
      "name": "3-Digit Repeating Numbers",
      "slug": "3d-repeating",
      "type": "list",
      "count": 10,
      "manifestUri": "ipfs://bafybeigexamplerepeatingmanifest",
      "tags": ["numeric", "pattern"],
      "subsetOf": [
        "0x06c904b2ede24bd826ce683baf10d28283643d3f3380288e3026038f7a098457"
      ]
    },
    {
      "setId": "0xe77424b93db877b70fca8e7c56aa0b88bdb8c1a5a8d15fa4b0a3455697b36476",
      "name": "English 5-Letter Words (Illustrative Snapshot)",
      "slug": "en-5-letter-sample",
      "type": "list",
      "count": 5,
      "manifestUri": "ipfs://bafybeigexampleen5manifest",
      "tags": ["dictionary", "5-char"]
    }
  ]
}
```

## Copyright

Copyright and related rights waived via [CC0](https://creativecommons.org/publicdomain/zero/1.0/).
