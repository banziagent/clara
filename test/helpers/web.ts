/**
 * A stand-in for the web app's build, with the parts `clara export --static` reads and copies,
 * so a test of the export never depends on `npm run build` having run.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tempDir } from './tmp.js';

/** A build with the parts the export reads and copies. */
export function webBuild(dir = tempDir('clara-web-')): string {
  mkdirSync(join(dir, 'assets'), { recursive: true });
  mkdirSync(join(dir, '.vite'), { recursive: true });
  writeFileSync(
    join(dir, 'index.html'),
    [
      '<!doctype html>',
      '<html lang="en">',
      '  <head>',
      '    <meta charset="utf-8" />',
      '    <meta name="viewport" content="width=device-width, initial-scale=1" />',
      '    <title>Clara</title>',
      '    <script type="module" crossorigin src="./assets/index-4f2a9c.js"></script>',
      '    <link rel="stylesheet" crossorigin href="./assets/index-81be07.css">',
      '  </head>',
      '  <body>',
      '    <div id="clara"></div>',
      '  </body>',
      '</html>',
      '',
    ].join('\n'),
  );
  writeFileSync(join(dir, 'assets', 'index-4f2a9c.js'), 'export {};\n');
  writeFileSync(join(dir, 'assets', 'index-81be07.css'), 'body{margin:0}\n');
  writeFileSync(join(dir, '.vite', 'manifest.json'), '{}\n');
  return dir;
}
