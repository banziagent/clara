// Checks on the installed package that need the library (M1): `clara/node` loads, a board
// made through it on disk reads back the same from a second process, and the format's JSON
// Schemas resolve as `clara/schemas/<name>.schema.json`. Then E1's two commands: `clara
// doctor` on that board, and `clara demo --headless`, which needs the scripted agent, its
// template and the MCP server all to be in the package and to find each other. Last, `clara
// github setup`, whose workflow templates must ship in the package and name its version.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export async function check({ project, installed, env, sh, pkg }) {
  const manifest = JSON.parse(readFileSync(join(installed, 'package.json'), 'utf8'));
  const types = manifest.exports['./node'].types;
  if (!existsSync(join(installed, types))) throw new Error(`types entry ${types} is missing`);
  console.log(`clara/node types -> ${types}`);

  const name = JSON.stringify(`${pkg.name}/node`);
  const write = join(project, 'write.mjs');
  writeFileSync(
    write,
    `import { diskStorage, execute, projectInit, systemEnv, ticketClaim, ticketCreate } from ${name};
const session = { storage: diskStorage('.clara'), env: systemEnv() };
await execute(projectInit, session, 'sherwin', { key: 'GEN', name: 'Smoke' });
await execute(ticketCreate, session, 'sherwin', { title: 'Email links' });
await execute(ticketClaim, session, 'agent:claude', { id: 'GEN-1' });
`,
  );
  sh(process.execPath, [write], { cwd: project, env, shell: false });

  const read = join(project, 'read.mjs');
  writeFileSync(
    read,
    `import { diskStorage, execute, systemEnv, ticketGet } from ${name};
const session = { storage: diskStorage('.clara'), env: systemEnv() };
const { value } = await execute(ticketGet, session, 'sherwin', { id: 'GEN-1' });
console.log(value.ticket.status + ' ' + value.ticket.assignee);
`,
  );
  const seen = sh(process.execPath, [read], { cwd: project, env, shell: false });
  if (seen !== 'in_progress agent:claude') throw new Error(`clara/node read back "${seen}"`);
  console.log(`clara/node board on disk -> GEN-1 ${seen}`);

  // The format's JSON Schemas resolve through the package's exports.
  const schemaName = `${pkg.name}/schemas/ticket.schema.json`;
  const schema = join(project, 'schema.mjs');
  writeFileSync(
    schema,
    `import { readFileSync } from 'node:fs';
const url = import.meta.resolve(${JSON.stringify(schemaName)});
console.log(JSON.parse(readFileSync(new URL(url), 'utf8')).title);
`,
  );
  const title = sh(process.execPath, [schema], { cwd: project, env, shell: false });
  if (title !== 'Clara ticket') throw new Error(`${schemaName} has the title "${title}"`);
  console.log(`${schemaName} -> ${title}`);

  const clara = join(project, 'node_modules', '.bin', 'clara');
  const doctor = JSON.parse(sh(clara, ['doctor', '--json'], { cwd: project, env }));
  if (doctor.errors !== 0) throw new Error(`clara doctor found ${JSON.stringify(doctor.findings)}`);
  console.log(`clara doctor -> ${doctor.errors} errors, ${doctor.warnings} warnings`);

  const demo = JSON.parse(sh(clara, ['demo', '--headless', '--json'], { cwd: project, env }));
  if (!demo.simulation || !demo.passed || demo.merged !== 5 || demo.answered !== 1) {
    throw new Error(`clara demo --headless gave ${JSON.stringify(demo)}`);
  }
  console.log(`clara demo --headless -> ${demo.merged} merged, checks pass`);

  const setup = JSON.parse(
    sh(clara, ['--as', 'sherwin', 'github', 'setup', 'all', '--json'], { cwd: project, env }),
  );
  // validate, sync, routines, work, publish and digest (WORKFLOWS in cli/github/setup.ts).
  if (setup.written.length !== 6)
    throw new Error(`clara github setup gave ${JSON.stringify(setup)}`);
  const sync = readFileSync(join(project, '.github', 'workflows', 'clara-sync.yml'), 'utf8');
  if (!sync.includes(`npx --yes ${pkg.name}@${pkg.version} github action sync`)) {
    throw new Error(`clara-sync.yml does not run ${pkg.name}@${pkg.version}`);
  }
  console.log(
    `clara github setup all -> ${setup.written.length} workflows, ${pkg.name}@${pkg.version}`,
  );
}
