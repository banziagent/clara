/**
 * `clara github action <mode>` (D12, D-133): what Clara's GitHub Action runs. Each mode is code
 * here, run in the same process as any other command and through the same operations; the
 * composite action in `action/` only sets up Node and calls this.
 */
import { closest, fail } from '../../library/errors.js';
import type { Context } from '../run.js';
import { type ActionsRun, actionsRun } from './actions.js';

type Mode = (context: Context, run: ActionsRun, input: Record<string, unknown>) => Promise<number>;

const MODES: Record<string, () => Promise<Mode>> = {
  validate: async () => (await import('./validate.js')).validate,
  sync: async () => (await import('./sync.js')).syncMode,
  publish: async () => (await import('./publish.js')).publish,
  digest: async () => (await import('./digest.js')).digest,
  work: async () => (await import('./work.js')).workMode,
};

/** The modes there are, in the order the help lists them. */
export const ACTION_MODES = Object.keys(MODES);

export async function githubAction(
  context: Context,
  input: Record<string, unknown>,
): Promise<number> {
  const mode = typeof input.mode === 'string' ? input.mode : '';
  const load = Object.hasOwn(MODES, mode) ? MODES[mode] : undefined;
  if (load === undefined) {
    const near = closest(mode, ACTION_MODES);
    throw fail(
      'INVALID_INPUT',
      `"${mode.slice(0, 40)}" is not a mode of Clara's GitHub Action.`,
      `${near === undefined ? '' : `Did you mean ${near}? `}The modes are ${ACTION_MODES.join(', ')}.`,
    );
  }
  const run = actionsRun(context.io.env);
  return (await load())(context, run, input);
}
