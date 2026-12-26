import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';
import { generateIcons } from './generate-icons.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');
const distDir = resolve(rootDir, 'dist');
const isWatch = process.argv.includes('--watch');

function ensureIcons() {
  const expected = ['icon16.png', 'icon48.png', 'icon128.png'];
  if (!expected.every((name) => existsSync(resolve(rootDir, 'public/icons', name)))) {
    generateIcons();
  }
}

function copyStaticAssets() {
  mkdirSync(distDir, { recursive: true });
  cpSync(resolve(rootDir, 'public/manifest.json'), resolve(distDir, 'manifest.json'));
  cpSync(resolve(rootDir, 'public/icons'), resolve(distDir, 'icons'), { recursive: true });
  cpSync(resolve(rootDir, 'src/sidepanel/index.html'), resolve(distDir, 'sidepanel.html'));
  cpSync(resolve(rootDir, 'src/sidepanel/styles.css'), resolve(distDir, 'sidepanel.css'));
}

const buildConfigs = [
  {
    entryPoints: [resolve(rootDir, 'src/content/index.ts')],
    outfile: resolve(distDir, 'content.js'),
    bundle: true,
    format: 'iife',
    target: 'chrome120',
    platform: 'browser',
    sourcemap: true,
  },
  {
    entryPoints: [resolve(rootDir, 'src/background/index.ts')],
    outfile: resolve(distDir, 'background.js'),
    bundle: true,
    format: 'esm',
    target: 'chrome120',
    platform: 'browser',
    sourcemap: true,
  },
  {
    entryPoints: [resolve(rootDir, 'src/sidepanel/index.ts')],
    outfile: resolve(distDir, 'sidepanel.js'),
    bundle: true,
    format: 'esm',
    target: 'chrome120',
    platform: 'browser',
    sourcemap: true,
  },
];

async function run() {
  ensureIcons();

  if (!isWatch) {
    rmSync(distDir, { recursive: true, force: true });
  }
  copyStaticAssets();

  if (isWatch) {
    const contexts = await Promise.all(buildConfigs.map((cfg) => esbuild.context(cfg)));
    await Promise.all(contexts.map((ctx) => ctx.watch()));
    console.log('Watching extension source files... (static assets copied once)');
  } else {
    await Promise.all(buildConfigs.map((cfg) => esbuild.build(cfg)));
    console.log('Built extension to extension/dist/');
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
