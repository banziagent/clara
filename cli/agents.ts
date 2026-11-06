/**
 * `clara agents` (D8): the agent programs Clara can start and whether each is on this machine,
 * then every agent the board names and what would stop it from starting here.
 */
import { EXPERIMENTAL } from '../library/conductor/adapter.js';
import { builtInAdapters } from '../library/conductor/adapters/index.js';
import { type AdapterReport, type AgentReport, agentsReport } from '../library/conductor/agents.js';
import { loadBoard } from '../library/ops/load.js';
import { table } from './print.js';
import type { Context } from './run.js';

/** What the adapter's probe found, in a few words. Never the account it is signed in with. */
function found(context: Context, adapter: AdapterReport): string {
  const p = context.printer.paint;
  const detection = adapter.detection;
  if (detection === null) return p.dim('each profile names its program');
  if (!detection.installed) return p.yellow('not installed');
  const words = [detection.version ?? 'installed'];
  if (detection.signedIn === true) words.push('signed in');
  if (detection.signedIn === false) words.push(p.yellow('not signed in'));
  return words.join(', ');
}

/** The profile Clara holds it to, or that it has none Clara can hold it to. */
function permissions(adapters: readonly AdapterReport[], agent: AgentReport): string {
  const adapter = adapters.find((each) => each.id === agent.adapter);
  return adapter !== undefined && !adapter.capabilities.permissions ? 'its own' : agent.permissions;
}

export async function runAgents(context: Context): Promise<number> {
  const session = context.session();
  const board = await loadBoard(session.storage);
  const adapters = context.io.agents?.() ?? builtInAdapters();
  const report = await agentsReport(board, adapters, context.io.env);

  if (context.globals.json) {
    context.json(report);
    return 0;
  }
  if (context.globals.quiet) return 0;
  const p = context.printer.paint;
  const columns = context.printer.columns;

  const programs = table(
    report.adapters.map((adapter) => [
      p.bold(adapter.id),
      `${adapter.title}${adapter.experimental ? p.dim(' (experimental)') : ''}`,
      found(context, adapter),
    ]),
    columns,
    1,
  );
  // The label in full under the table, where a narrow terminal cannot cut it short (B5).
  const note = report.adapters.some((adapter) => adapter.experimental)
    ? [
        p.dim(
          `  Experimental: ${EXPERIMENTAL.replace(/^experimental, /, '')}, written from its documentation.`,
        ),
      ]
    : [];
  const lines = [p.bold('Agent programs'), ...programs.map((line) => `  ${line}`), ...note, ''];

  if (report.agents.length === 0) {
    context.out([
      ...lines,
      'This board names no agents yet.',
      p.dim(
        'Assign a ticket to agent:claude, add a routing rule, or write a profile in .clara/agents (docs/FORMAT.md).',
      ),
    ]);
    return 0;
  }

  const agents = table(
    report.agents.map((agent) => [
      p.bold(`agent:${agent.name}`),
      `${agent.adapter}${agent.profile ? '' : p.dim(' (no profile)')}`,
      permissions(report.adapters, agent),
      agent.problem === undefined ? p.green('ready') : p.red('cannot start'),
    ]),
    columns,
    1,
  );
  const problems = report.agents.flatMap((agent) =>
    agent.problem === undefined ? [] : [`  agent:${agent.name}: ${agent.problem}`],
  );
  context.out([
    ...lines,
    p.bold('Agents on this board'),
    ...agents.map((line) => `  ${line}`),
    ...(problems.length === 0 ? [] : ['', ...problems]),
    ...(report.agents.some((agent) => permissions(report.adapters, agent) === 'its own')
      ? [
          '',
          p.dim(
            'An agent whose permissions are its own does what its command allows: Clara cannot hold it to guarded or auto.',
          ),
        ]
      : []),
  ]);
  return 0;
}
