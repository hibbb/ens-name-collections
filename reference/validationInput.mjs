import { readFileSync } from 'node:fs';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';

const ajv = new Ajv2020({ ownProperties: true, strictTypes: false });
addFormats(ajv, ['uri', 'date-time']);
function schema(kind) {
  return JSON.parse(readFileSync(new URL(`../schemas/${kind}.schema.json`, import.meta.url), 'utf8'));
}
const collection = schema('collection');
export const checkManifest = ajv.compile(collection);
export const checkIndex = ajv.compile(schema('index'));
export const checkEntries = ajv.compile(
  collection.properties.definition.oneOf.find(s => s.properties.type.const === 'list').properties.entries
);

// JSON.parse validates syntax but discards repeated keys. In valid JSON only
// object keys are followed by a colon. Compare their decoded values per object.
export function parseBytes(bytes) {
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  const value = JSON.parse(text);
  const objects = [];
  for (const [token] of text.matchAll(/[{}]|"(?:[^"\\]|\\.)*"\s*:?/gu)) {
    if (token === '{') objects.push(new Set());
    else if (token === '}') objects.pop();
    else if (token.endsWith(':')) {
      const key = JSON.parse(token.slice(0, -1));
      const keys = objects.at(-1);
      if (keys.has(key)) throw new SyntaxError('Duplicate JSON key: ' + key);
      keys.add(key);
    }
  }
  return value;
}
