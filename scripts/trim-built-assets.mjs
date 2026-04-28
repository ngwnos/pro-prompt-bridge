import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const publicDir = path.resolve(__dirname, '..', 'public');
const textExtensions = new Set(['.css', '.html', '.js', '.svg']);

function trimFile(filePath) {
  const original = readFileSync(filePath, 'utf8');
  const trimmed = original
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, ''))
    .join('\n');

  if (trimmed !== original) {
    writeFileSync(filePath, trimmed);
  }
}

function walk(dirPath) {
  for (const entry of readdirSync(dirPath)) {
    const filePath = path.join(dirPath, entry);
    const stats = statSync(filePath);

    if (stats.isDirectory()) {
      walk(filePath);
      continue;
    }

    if (stats.isFile() && textExtensions.has(path.extname(filePath))) {
      trimFile(filePath);
    }
  }
}

walk(publicDir);
