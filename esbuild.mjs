import * as esbuild from 'esbuild';

const opts = {
  entryPoints: { extension: 'src/extension.ts', 'ls/plugin': 'src/ls/plugin.ts' },
  bundle: true,
  platform: 'node',
  target: 'node18',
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
