import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../public/', import.meta.url));
const marker = '<script src="/attribution.js"></script>';
const injection = marker + '<script src="/contact-resilience.js"></script>';
const check = process.argv.includes('--check');

async function htmlFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...await htmlFiles(path));
    else if (entry.name.endsWith('.html')) files.push(path);
  }
  return files;
}

const files = await htmlFiles(root);
const changes = [];
for (const path of files) {
  const source = await readFile(path, 'utf8');
  if (source.split(marker).length !== 2) throw new Error(`Expected one attribution marker in ${path}`);
  if (source.includes(injection)) continue;
  if (source.includes('/contact-resilience.js')) throw new Error(`Unexpected script placement in ${path}`);
  changes.push({ path, source: source.replace(marker, injection) });
}
if (check && changes.length) throw new Error(`${changes.length} HTML files still need injection`);
if (!check) for (const change of changes) await writeFile(change.path, change.source);
console.log(`${files.length} HTML files checked; ${check ? 0 : changes.length} updated`);
