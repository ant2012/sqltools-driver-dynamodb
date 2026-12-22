import * as esbuild from 'esbuild';

const opts = {
  entryPoints: { extension: 'src/extension.ts', 'ls/plugin': 'src/ls/plugin.ts' },
  bundle: true,
  platform: 'node',
  // The AWS SDK needs Node 20, which VS Code ships since 1.90 (engines.vscode in package.json).
  target: 'node20',
  format: 'cjs',
  outdir: 'out',
  // ssh2 (via @sqltools/base-driver) loads these optional native modules inside try/catch.
  external: ['vscode', 'cpu-features', '*.node'],
  sourcemap: true,
};

if (process.argv.includes('--watch')) {
  await (await esbuild.context(opts)).watch();
} else {
  await esbuild.build(opts);
}
