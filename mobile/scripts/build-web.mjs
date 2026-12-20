import { build } from 'esbuild';
import { resolve } from 'node:path';
await build({
  entryPoints: [resolve('src/app.js')],
  outfile: resolve('www/app.js'),
  bundle: true,
  platform: 'browser',
  format: 'iife',
  target: ['es2022'],
  minify: true,
  legalComments: 'none'
});
console.log('MAZESTA ASTRAL mobile bundle ready.');