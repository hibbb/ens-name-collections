// Publisher-side examples only. No generator or filter is part of a manifest.
import { pathToFileURL } from 'node:url';

// Local demonstration limit. Six digits suffice for one million names.
export function digitNames(width, { palindrome = false } = {}) {
  if (!Number.isInteger(width) || width < 1 || width > 6) {
    throw new RangeError('Choose a width from 1 to 6.');
  }
  const digits = palindrome ? Math.ceil(width / 2) : width;
  return Array.from({ length: 10 ** digits }, (_, i) => {
    const prefix = String(i).padStart(digits, '0');
    const suffix = palindrome ? [...prefix.slice(0, Math.floor(width / 2))].reverse().join('') : '';
    return prefix + suffix + '.eth';
  });
}

// Use only when preparing unpublished input. Review changes before publishing.
export function normalizeForPublication(names, normalize) {
  if (typeof normalize !== 'function') throw new TypeError('Supply the intended ENSIP-15 normalizer.');
  return [...new Set(names.map(name => normalize(name)))];
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [width, flag, ...rest] = process.argv.slice(2);
  if (rest.length || (flag !== undefined && flag !== '--palindrome')) {
    throw new Error('Usage: node reference/generate.mjs WIDTH [--palindrome]');
  }
  console.log(JSON.stringify(digitNames(Number(width), { palindrome: Boolean(flag) })));
}
