/**
 * The approval bridge at the command line (D8, D-107). An agent in a guarded run asks to use a
 * tool its rules do not allow; `clara start`, `clara work` and `clara runs` show the question,
 * and `clara allow` or `clara deny` answers it, from any terminal on the machine running it.
 * The terminal running the agent only shows it: Ctrl-C there stops the run, and a prompt would
 * take that key away.
 */
import { type Ask, askSummary } from '../library/model/ask.js';
import { type AnyOperation, findOperation } from '../library/ops/registry.js';
import { firstLine } from './print.js';
import type { Context } from './run.js';

/**
 * A question the agent asked, with how to answer it, after `lead`: an indent, or the ticket
 * when several runs share the terminal. Agent text is shown, never obeyed.
 */
export function askLines(context: Context, ask: Ask, lead = '  '): string[] {
  const p = context.printer.paint;
  const room = Math.max(20, context.printer.columns - 24);
  return [
    `${lead}${p.yellow('asks')} ${firstLine(askSummary(ask), room)}`,
    p.dim(`    clara allow ${ask.ticket}, or clara deny ${ask.ticket} "why", in another terminal`),
  ];
}

/** How a question was answered, in a line after `lead`. */
export function answeredLine(context: Context, ask: Ask, lead = '  '): string {
  const p = context.printer.paint;
  const answer = ask.answer;
  if (answer === null) return `${lead}${p.dim('still waiting')} ${firstLine(askSummary(ask), 60)}`;
  const what = firstLine(askSummary(ask), Math.max(20, context.printer.columns - 40));
  if (answer.by === 'system') {
    return `${lead}${p.yellow('denied')} ${what} ${p.dim(`(${answer.note ?? 'no answer'})`)}`;
  }
  const word = answer.allow ? p.green('allowed') : p.yellow('denied');
  return `${lead}${word} ${what} ${p.dim(`by ${answer.by}`)}`;
}

interface Answered {
  ask: Ask;
  waiting: number;
}

/** `clara allow` and `clara deny`: one answer to the oldest question, or the one named. */
export async function runAnswer(
  context: Context,
  input: Record<string, unknown>,
  allow: boolean,
): Promise<number> {
  const result = await context.call<Answered>(findOperation('run.answer') as AnyOperation, {
    id: input.id,
    allow,
    ...(typeof input.ask === 'string' && { ask: input.ask }),
    ...(typeof input.note === 'string' && input.note.trim() !== '' && { note: input.note }),
  });
  const { ask, waiting } = result.value;
  if (context.globals.json) {
    context.json(result.value);
    return 0;
  }
  if (context.globals.quiet) return 0;
  const p = context.printer.paint;
  context.out([
    answeredLine(context, ask, ''),
    ...(waiting > 0
      ? [
          p.dim(
            `${ask.ticket}'s run has ${waiting} more waiting: clara runs ${ask.ticket} shows them.`,
          ),
        ]
      : []),
  ]);
  return 0;
}
