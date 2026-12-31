# Why ENS name collections need a shared identity

A name manager monitors expirations for three-digit `.eth` names. A marketplace tracks listings for those names. An analyst measures their registration rate. Before the three applications can compare results, they need to answer one question: **Are we looking at exactly the same names?**

ENS has an open-ended namespace. Applications often work with a finite part of it. The [999 Club](../examples/999-club.collection.json), for example, contains the 1,000 names from `000.eth` through `999.eth`. Registrations lapse, listings expire, and token IDs can change. None of those events changes which names belong to the club.

The [ENS Name Collections proposal](../ensips/x.md) gives a finite set of names a stable identity that anyone can compute and verify across applications, data sources, and time.

## 1. Reuse a query across services

When ENSBook refreshes market data, it identifies the current asset for each eligible name and requests the [lowest listing](https://docs.opensea.io/reference/get_best_listing_nft) and [highest offer](https://docs.opensea.io/reference/get_best_offer_nft) separately. With a cold cache, refreshing both sides for 1,000 eligible assets takes 2,000 quote requests before retries.

Services already support different kinds of batching. [OpenSea](https://docs.opensea.io/reference/get_nfts_batch) retrieves NFTs by asset identifier. [Grails](https://docs.grails.app/docs/api/search/bulk) accepts a list of ENS names. To repeat a query across providers, an application still has to maintain its own list or check that each provider's category covers the same names.

A service that imports and verifies a collection manifest could accept its `setId` in subsequent queries. It could reuse the membership index while refreshing registrations, listings, and sales independently. The identifier tells both parties which names to query. Any reduction in upstream requests depends on how the service indexes and batches the data.

## 2. Make the denominator verifiable

In a December 30, 2026 sample, we read all ten pages of the [Grails 999 Club endpoint](https://api.grails.app/api/v1/clubs/999?page=1&limit=100). The API classified 659 names as registered, 277 in the grace period, and 64 in the premium period.

| Question | Calculation | Result |
| --- | ---: | ---: |
| What share was marked registered? | 659 / 1,000 | 65.9% |
| What share was marked registered or in grace? | (659 + 277) / 1,000 | 93.6% |

Both figures describe the same 1,000 names. The difference comes from how the numerator treats the grace period. If each dashboard also silently excludes different names from its denominator, the difference becomes harder to explain.

Publishing a `setId` alongside the observation time and counting rule lets analysts check the sample before comparing metrics. If a word list replaces ten entries between reports, its size stays constant but its identifier changes. An analyst who retained the earlier list can rerun the comparison with membership held fixed.

These counts describe a paginated API sample. The live endpoint changes over time, and we did not independently verify the statuses at a single block.

## 3. Include names that have never been registered

Suppose a user wants alerts when any name on a word list becomes available. Even a complete history of NFT mints cannot reveal which never-registered words the user wants to track. A missing result from a marketplace API is also insufficient evidence that a name is available.

Starting with the full list lets the application check registration status for every candidate. It can discover never-registered names, keep expired names under observation, and mark failed lookups as unknown. The [Grails club API](https://docs.grails.app/docs/api/clubs/get-club) already returns registered and unregistered names together. A shared manifest would let another tool monitor the same candidates.

## 4. Keep membership stable as assets change

A name such as `123.eth` can be wrapped or unwrapped in ENSv1 and migrated to ENSv2. Under [ENSv2's mutable token ID mechanism](https://docs.ens.domains/ensv2/mutable-token-ids/), a permissions change can generate a new token ID even when the owner stays the same. A list of contract addresses and token IDs can therefore become stale while every name still belongs to the collection.

With normalized names as members, an indexer can track the same group over time and resolve each name to the appropriate asset at each observation. A marketplace still needs to verify the current asset before execution. An old listing, approval, or ownership claim does not carry over simply because the name remains in the set.

## 5. Verify a migration between data sources

Communities already share ENS collections through [CSV catalogs](https://github.com/Zimtente/ens-collections). To test whether a migration would preserve membership, we compared a fixed revision of one catalog with paginated Grails results. For the 999 Club, we also compared the names generated by ENSBook.

| Historical CSV | Grails sample | Other source | Unique names per source | Unmatched names |
| --- | --- | --- | ---: | ---: |
| [999 Club](https://github.com/Zimtente/ens-collections/blob/d1d8b2eead12a86e411479707e2131c91cf080f9/collections/999-club.csv) | [999](https://api.grails.app/api/v1/clubs/999?page=1&limit=100) | ENSBook | 1,000 | 0 |
| [Three-digit palindromes](https://github.com/Zimtente/ens-collections/blob/d1d8b2eead12a86e411479707e2131c91cf080f9/collections/3-digit-palindromes.csv) | [3_digit_palindromes](https://api.grails.app/api/v1/clubs/3_digit_palindromes?page=1&limit=100) | — | 100 | 0 |
| [UN countries](https://github.com/Zimtente/ens-collections/blob/d1d8b2eead12a86e411479707e2131c91cf080f9/collections/un-countries.csv) | [un_countries](https://api.grails.app/api/v1/clubs/un_countries?page=1&limit=100) | — | 193 | 0 |

We read CSV labels as strings to preserve leading zeros, appended `.eth`, checked ENSIP-15 normalization, and compared the unique names directly. We then computed each source's `setId` locally with the [reference calculator](../reference/computeSetId.mjs). Within each row, all sources produced the same identifier. The sources may share upstream data. This comparison demonstrates equivalence of the sampled lists and makes no claim about third-party adoption.

Why compare identifiers when we can exchange files? A fixed link preserves a particular revision, and a file digest checks its exact bytes. A migration can change the encoding or order without changing membership. Conversely, a list can change members without changing size.

We tested both cases using JSON arrays derived from the 999 Club CSV:

| Controlled change | Count | File digest | `setId` |
| --- | ---: | --- | --- |
| Reverse the order of all entries | 1,000 | Changed | Unchanged |
| Replace `000.eth` with `1000.eth` | 1,000 | Changed | Changed |

Once each side has computed its identifier, the two services can check whether membership survived the migration. If the identifiers differ, they can compare the lists to locate the changes.

## What the proposal standardizes

A **manifest** lists full names inline or points to a file containing them and includes its byte digest. The **`setId`** depends only on the normalized, deduplicated names. An **index** helps applications discover manifests and recognize identical sets across publishers.

Anyone can publish a collection. Each application chooses its sources and verifies the complete list. It can independently generate an expected set and compare identifiers to check coverage. A `setId` alone cannot reconstruct a list. Communities remain free to choose their own categories, and applications retain control of registration checks, ownership lookups, pricing, and analytics. No central registry or changes to ENS contracts are required.
