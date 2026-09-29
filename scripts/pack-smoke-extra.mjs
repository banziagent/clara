// Checks on the installed package that need the library (M1): `clara/node` loads, and a
// board made through it on disk reads back the same from a second process.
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
}
