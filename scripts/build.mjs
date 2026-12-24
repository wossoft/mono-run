import { cp, mkdir } from 'node:fs/promises';
import path from 'node:path';
import * as esbuild from 'esbuild';

const watch = process.argv.includes('--watch');
const production = process.argv.includes('--production');

const rootDir = path.resolve(import.meta.dirname, '..');
const distHelpersDir = path.join(rootDir, 'dist', 'helpers');

async function copyStaticAssets() {
  await mkdir(distHelpersDir, { recursive: true });
  await cp(
    path.join(rootDir, 'resources', 'gradle', 'monorun-debug.init.gradle'),
    path.join(distHelpersDir, 'monorun-debug.init.gradle'),
  );
}

/** @type {import('esbuild').BuildOptions} */
const sharedOptions = {
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  sourcemap: !production,
  minify: production,
  logLevel: 'info',
};

/** @type {import('esbuild').BuildOptions} */
const extensionConfig = {
  ...sharedOptions,
  entryPoints: [path.join(rootDir, 'src', 'extension.ts')],
  outfile: path.join(rootDir, 'dist', 'extension.cjs'),
  external: ['vscode'],
};

/** @type {import('esbuild').BuildOptions} */
const bootstrapConfig = {
  ...sharedOptions,
  entryPoints: [path.join(rootDir, 'src', 'helpers', 'node-bootstrap.ts')],
  outfile: path.join(distHelpersDir, 'node-bootstrap.cjs'),
};

async function run() {
  await copyStaticAssets();

  if (watch) {
    const [extCtx, bootCtx] = await Promise.all([
      esbuild.context(extensionConfig),
      esbuild.context(bootstrapConfig),
    ]);
    await Promise.all([extCtx.watch(), bootCtx.watch()]);
    console.log('[monorun] watching for changes...');
    return;
  }

  await Promise.all([
    esbuild.build(extensionConfig),
    esbuild.build(bootstrapConfig),
  ]);
}

run().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
