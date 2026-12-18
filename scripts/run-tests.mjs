import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const tempDir = mkdtempSync(join(tmpdir(), 'travel-plan-tests-'));
const outFile = join(tempDir, 'sync.test.mjs');

try {
  await build({
    entryPoints: [resolve('tests/sync.test.ts')],
    outfile: outFile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    define: {
      __APP_BUILD_ID__: JSON.stringify('test-build'),
    },
  });

  execFileSync(process.execPath, ['--test', outFile], { stdio: 'inherit' });
} finally {
  rmSync(tempDir, { recursive: true, force: true });
}
