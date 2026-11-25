/**
 * `clara prs`: what GitHub last said about the pull request of each ticket that names one
 * (D-162), as `clara serve` and `clara sync` keep it on this machine.
 */
import type { KnownPullRequest } from '../library/github/pr.js';
import { type AnyOperation, findOperation } from '../library/ops/registry.js';
import { table, when } from './print.js';
import type { Context } from './run.js';

/** A pull request's state in a word, coloured as the board colours it. */
function stateWord(context: Context, pr: KnownPullRequest): string {
  const p = context.printer.paint;
  if (pr.state === 'merged') return p.green('merged');
  if (pr.state === 'closed') return p.dim('closed');
  return p.cyan('open');
}

function checksWord(context: Context, pr: KnownPullRequest): string {
  const p = context.printer.paint;
  if (pr.state !== 'open' || pr.checks === 'none') return '';
  if (pr.checks === 'failing') return p.red('checks failing');
  if (pr.checks === 'pending') return p.yellow('checks running');
  return p.green('checks passing');
}

export async function runPrs(context: Context): Promise<number> {
  const listed = await context.call<{ prs: KnownPullRequest[] }>(
    findOperation('pr.list') as AnyOperation,
    {},
  );
  const { prs } = listed.value;
  if (context.globals.json) {
    context.json({ prs });
    return 0;
  }
  if (context.globals.quiet) return 0;
  const p = context.printer.paint;
  if (prs.length === 0) {
    context.out([
      'No pull request states known on this machine yet.',
      p.dim(
        '`clara sync` asks GitHub about the pull requests of tickets in progress and in review, and `clara serve` asks about once a minute.',
      ),
    ]);
    return 0;
  }
  const rows = prs.map((pr) => [
    p.bold(pr.ticket),
    `#${pr.number}`,
    stateWord(context, pr),
    checksWord(context, pr),
    pr.url,
    p.dim(`asked ${when(pr.read)}`),
  ]);
  context.out(table(rows, context.printer.columns, 4));
  return 0;
}
