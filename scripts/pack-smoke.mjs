// Packs the tarball exactly as npm would publish it, installs it into an empty folder under
// the OS temporary directory, and runs the installed command. This catches files that are
// missing from the package and anything that only works inside the repo.
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const work = mkdtempSync(join(tmpdir(), 'clara-pack-'));
const windows = process.platform === 'win32';

/**
 * Runs a command and returns its output. `npm` and the `.cmd` shims need a shell on Windows.
 * There, only words that need quoting are quoted: cmd.exe resolves `%~dp0` inside `npm.cmd`
 * to the current directory when a bare name found on PATH is quoted, and npm then looks for
 * itself in the wrong place.
 */
function sh(command, args, options = {}) {
  const viaShell = windows && options.shell !== false;
  const quote = (word) => (/[\s&()^%!"]/.test(word) ? `"${word.replaceAll('"', '""')}"` : word);
  const run = viaShell
    ? spawnSync([command, ...args].map(quote).join(' '), {
        encoding: 'utf8',
        ...options,
        shell: true,
      })
    : spawnSync(command, args, { encoding: 'utf8', ...options, shell: false });
  if (run.status !== 0) {
    console.error(`$ ${command} ${args.join(' ')}\n${run.stdout}\n${run.stderr}`);
    throw new Error(`${command} exited with ${run.status}`);
  }
  return run.stdout.trim();
}

try {
  if (!existsSync(join(root, 'dist', 'cli.js'))) throw new Error('Run `npm run build` first.');
  sh('npm', ['pack', '--ignore-scripts', '--pack-destination', work], { cwd: root });
  const tarball = readdirSync(work).find((file) => file.endsWith('.tgz'));
  if (!tarball) throw new Error('npm pack produced no tarball');

  const project = join(work, 'project');
  mkdirSync(project);
  writeFileSync(join(project, 'package.json'), '{"name":"smoke","private":true,"type":"module"}\n');
  sh(
    'npm',
    ['install', join(work, tarball), '--ignore-scripts', '--no-audit', '--no-fund', '--offline'],
    {
      cwd: project,
      env: { ...process.env, CLARA_HOME: join(work, 'home') },
    },
  );

  const installed = join(project, 'node_modules', pkg.name);
  const manifest = JSON.parse(readFileSync(join(installed, 'package.json'), 'utf8'));
  if (manifest.dependencies && Object.keys(manifest.dependencies).length > 0) {
    throw new Error('The published package must have no runtime dependencies (DECISIONS D-003).');
  }
  if (manifest.scripts?.postinstall || manifest.scripts?.install || manifest.scripts?.preinstall) {
    throw new Error('The published package must have no install scripts.');
  }

  const env = { ...process.env, CLARA_HOME: join(work, 'home'), NO_COLOR: '1' };
  for (const command of Object.keys(pkg.bin)) {
    const binPath = join(project, 'node_modules', '.bin', command);
    const out = sh(binPath, ['--version'], { cwd: project, env });
    if (out !== pkg.version)
      throw new Error(`${command} --version printed "${out}", expected ${pkg.version}`);
    console.log(`${command} --version -> ${out}`);
  }

  // The library entry loads and reports the same version.
  const probe = join(project, 'probe.mjs');
  writeFileSync(
    probe,
    `import { VERSION } from ${JSON.stringify(pkg.name)};\nconsole.log(VERSION);\n`,
  );
  const libVersion = sh(process.execPath, [probe], { cwd: project, env, shell: false });
  if (libVersion !== pkg.version) throw new Error(`library VERSION is "${libVersion}"`);
  console.log(`import { VERSION } from '${pkg.name}' -> ${libVersion}`);

  // CommonJS hosts (older tools, Jest) load it with require, where Node can require ES modules.
  if (process.features.require_module) {
    const cjs = join(project, 'probe.cjs');
    writeFileSync(cjs, `console.log(require(${JSON.stringify(pkg.name)}).VERSION);\n`);
    const required = sh(process.execPath, [cjs], { cwd: project, env, shell: false });
    if (required !== pkg.version) throw new Error(`require() gave VERSION "${required}"`);
    console.log(`require('${pkg.name}').VERSION -> ${required}`);
  }
  if (!existsSync(join(installed, manifest.types)))
    throw new Error(`types entry ${manifest.types} is missing`);
  console.log(`types -> ${manifest.types}`);

  // Later milestones add their own checks against the installed package.
  const extra = join(root, 'scripts', 'pack-smoke-extra.mjs');
  if (existsSync(extra)) {
    const mod = await import(pathToFileURL(extra).href);
    await mod.check({ project, installed, env, sh, pkg });
  }
  console.log('package smoke test passed');
} finally {
  rmSync(work, { recursive: true, force: true });
}
