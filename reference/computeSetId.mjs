/**
 * ENS Name Collections v1.0 — Zero-dependency reference implementation for computing `setId`.
 *
 * NOTE: This reference script assumes input strings have ALREADY been normalized using
 * ENSIP-15 at the Unicode version declared in the manifest (e.g., via `@adraffy/ens-normalize`).
 */

import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';

export const DOMAIN_TAG = 'ENS-NAME-COLLECTION-V1\n';

/**
 * Compute deterministic SHA-256 `setId` and unique count from normalized ENS domain names.
 *
 * Encoding:
 *   SHA256(
 *     UTF8("ENS-NAME-COLLECTION-V1\n") ||
 *     for each unique entry sorted in ascending unsigned UTF-8 byte order:
 *       UINT32_BE(entryBytes.length) || entryBytes
 *   )
 *
 * @param {string[]} normalizedNames
 * @returns {{ count: number, setId: string }}
 */
export function computeSetId(normalizedNames) {
  if (!Array.isArray(normalizedNames) || normalizedNames.length === 0) {
    throw new Error('Collection entries must be a non-empty array.');
  }

  // Deduplicate by exact UTF-8 string bytes
  const uniqueMap = new Map();
  for (const name of normalizedNames) {
    if (typeof name !== 'string' || name.length === 0 || name.trim() !== name) {
      throw new Error(`Invalid entry string: ${JSON.stringify(name)}`);
    }
    const buf = Buffer.from(name, 'utf8');
    uniqueMap.set(name, buf);
  }

  // Sort strictly by unsigned UTF-8 byte order (locale-independent)
  const sortedBuffers = Array.from(uniqueMap.values()).sort(Buffer.compare);

  // Streaming SHA-256 (O(1) memory overhead)
  const hasher = crypto.createHash('sha256');
  hasher.update(Buffer.from(DOMAIN_TAG, 'utf8'));

  const lenBuf = Buffer.allocUnsafe(4);
  for (const entryBuf of sortedBuffers) {
    lenBuf.writeUInt32BE(entryBuf.length, 0);
    hasher.update(lenBuf);
    hasher.update(entryBuf);
  }

  return {
    count: sortedBuffers.length,
    setId: '0x' + hasher.digest('hex'),
  };
}

/**
 * Detect cyclic `subsetOf` references in a Multi-Collection Index.
 * @param {{ setId: string, subsetOf?: string[] }[]} collections
 * @returns {boolean} true if a cycle exists
 */
export function hasSubsetCycle(collections) {
  const graph = new Map();
  for (const col of collections) {
    graph.set(col.setId, col.subsetOf ?? []);
  }
  const WHITE = 0, GRAY = 1, BLACK = 2;
  const state = new Map();

  function dfs(node) {
    const s = state.get(node) ?? WHITE;
    if (s === GRAY) return true;
    if (s === BLACK) return false;
    state.set(node, GRAY);
    for (const parent of graph.get(node) ?? []) {
      if (dfs(parent)) return true;
    }
    state.set(node, BLACK);
    return false;
  }

  for (const col of collections) {
    if (dfs(col.setId)) return true;
  }
  return false;
}

// CLI entry point: `node reference/computeSetId.mjs 000.eth 001.eth`
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.length === 0) {
    console.error('Usage: node reference/computeSetId.mjs <name1> <name2> ...');
    process.exit(1);
  }
  console.log(JSON.stringify(computeSetId(args), null, 2));
}
