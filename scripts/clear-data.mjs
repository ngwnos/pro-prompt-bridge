import { existsSync, readFileSync } from 'node:fs';
import { readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

loadEnvFiles();

const dataDir = path.resolve(process.env.PROMPT_ROUTER_DATA_DIR || path.join(rootDir, 'data'));
const storePath = path.join(dataDir, 'store.json');
const attachmentsDir = path.join(dataDir, 'attachments');

await rm(storePath, { force: true });
await rm(attachmentsDir, { force: true, recursive: true });
await removeStoreTempFiles(dataDir);

process.stdout.write(`Cleared prompt runtime data from ${dataDir}\n`);

function loadEnvFiles() {
  const originalEnv = new Set(Object.keys(process.env));

  for (const fileName of ['.env', '.env.local']) {
    const filePath = path.join(rootDir, fileName);

    if (!existsSync(filePath)) {
      continue;
    }

    for (const line of readFileSync(filePath, 'utf8').split(/\r?\n/)) {
      const trimmed = line.trim();

      if (!trimmed || trimmed.startsWith('#')) {
        continue;
      }

      const separatorIndex = trimmed.indexOf('=');

      if (separatorIndex === -1) {
        continue;
      }

      const key = trimmed.slice(0, separatorIndex).trim();
      let value = trimmed.slice(separatorIndex + 1).trim();

      if (!key || originalEnv.has(key)) {
        continue;
      }

      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }

      process.env[key] = value;
    }
  }
}

async function removeStoreTempFiles(dirPath) {
  if (!existsSync(dirPath)) {
    return;
  }

  for (const entry of await readdir(dirPath)) {
    if (entry.startsWith('store.json.') && entry.endsWith('.tmp')) {
      await rm(path.join(dirPath, entry), { force: true });
    }
  }
}
