/**
 * Where Clara's GitHub Action runs (D-133), as GitHub Actions describes it to a step in its
 * environment: https://docs.github.com/actions/reference/workflows-and-actions/variables
 *
 * The Action's token arrives as `GITHUB_TOKEN`, from the action's `token` input. It goes to
 * GitHub's API, and to git and gh for the Action's own pulls, pushes and pull requests, each
 * time in that call's environment only: the Action takes it out of its own environment once read,
 * so nothing else Clara starts, a commit's hooks among them, inherits it. It is never printed,
 * and never in an address.
 */
import { appendFileSync, readFileSync } from 'node:fs';
import { fail } from '../../library/errors.js';
import { commandData, commandProperty } from './markdown.js';

/** The identity GitHub gives the Actions token, for the commits the Action makes. */
export const ACTIONS_BOT = {
  name: 'github-actions[bot]',
  email: '41898282+github-actions[bot]@users.noreply.github.com',
} as const;

/**
 * Variables that hand out credentials to whatever reads them. The Action takes them out of its
 * environment as it starts, and the work mode out of each agent's too, so an agent, and anything
 * it runs, has none of them.
 */
/** The variables git, gh and the Action read a token to GitHub from. */
const TOKEN_VARIABLES = [
  'GITHUB_TOKEN',
  'GH_TOKEN',
  'GH_ENTERPRISE_TOKEN',
  'GITHUB_ENTERPRISE_TOKEN',
];

export const CREDENTIAL_VARIABLES = [
  'GITHUB_TOKEN',
  'GH_TOKEN',
  'GH_ENTERPRISE_TOKEN',
  'GITHUB_ENTERPRISE_TOKEN',
  'ACTIONS_RUNTIME_TOKEN',
  'ACTIONS_RUNTIME_URL',
  'ACTIONS_ID_TOKEN_REQUEST_TOKEN',
  'ACTIONS_ID_TOKEN_REQUEST_URL',
  'ACTIONS_CACHE_URL',
  'ACTIONS_RESULTS_URL',
] as const;

export interface ActionsRun {
  /** `owner/name`. */
  repository: string;
  /** Such as `https://github.com`, or a GitHub Enterprise Server's address. */
  server: string;
  /** Such as `https://api.github.com`. */
  api: string;
  /** What started the run: `pull_request`, `push`, `schedule`, `workflow_dispatch`… */
  event: string;
  /** The file holding the event's payload. */
  eventPath: string | undefined;
  /** Such as `refs/heads/main`. */
  ref: string | undefined;
  /** Who started the run, as a GitHub login. */
  actor: string | undefined;
  /** The Action's token, from its `token` input. */
  token: string | undefined;
  /** Which of the variables that give git or gh a token to GitHub were set. */
  tokens: string[];
  /** The file a step's summary is added to. */
  summary: string | undefined;
  /** The file a step's outputs are added to. */
  output: string | undefined;
}

/** `owner/name` as GitHub allows it, which is safe to put in an API path: never `.` or `..`. */
const REPOSITORY = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/(?!\.\.?$)[A-Za-z0-9._-]{1,100}$/;

const set = (value: string | undefined): string | undefined =>
  value === undefined || value.trim() === '' ? undefined : value;

/** Reads the run from the environment, refusing when it is not GitHub Actions'. */
export function actionsRun(env: Record<string, string | undefined>): ActionsRun {
  const repository = set(env.GITHUB_REPOSITORY);
  if (env.GITHUB_ACTIONS !== 'true' || repository === undefined) {
    throw fail(
      'INVALID_INPUT',
      'clara github action runs as a step of a GitHub Actions workflow, and this is not one.',
      'On this machine, run the command itself, such as `clara doctor` or `clara sync`.',
    );
  }
  if (!REPOSITORY.test(repository)) {
    throw fail(
      'INVALID_INPUT',
      `GITHUB_REPOSITORY is "${repository.slice(0, 120)}", which is not a repository's owner/name.`,
      'GITHUB_REPOSITORY comes from GitHub Actions; a workflow should not set it.',
    );
  }
  return {
    repository,
    server: (set(env.GITHUB_SERVER_URL) ?? 'https://github.com').replace(/\/+$/, ''),
    api: (set(env.GITHUB_API_URL) ?? 'https://api.github.com').replace(/\/+$/, ''),
    event: set(env.GITHUB_EVENT_NAME) ?? 'unknown',
    eventPath: set(env.GITHUB_EVENT_PATH),
    ref: set(env.GITHUB_REF),
    actor: set(env.GITHUB_TRIGGERING_ACTOR) ?? set(env.GITHUB_ACTOR),
    token: set(env.GITHUB_TOKEN),
    tokens: TOKEN_VARIABLES.filter((name) => set(env[name]) !== undefined),
    summary: set(env.GITHUB_STEP_SUMMARY),
    output: set(env.GITHUB_OUTPUT),
  };
}

/** The event's payload, or undefined when the run has none to read. */
export function eventPayload(run: ActionsRun): unknown {
  if (run.eventPath === undefined) return undefined;
  try {
    return JSON.parse(readFileSync(run.eventPath, 'utf8'));
  } catch (error) {
    throw fail(
      'PARSE_ERROR',
      `The event GitHub Actions wrote to ${run.eventPath} could not be read: ${(error as Error).message}`,
      'Run the workflow again; the event comes from GitHub, not from the board.',
    );
  }
}

/** The branch a `refs/heads/...` ref names, or undefined for a tag or a pull request's ref. */
export function refBranch(ref: string | undefined): string | undefined {
  return ref?.startsWith('refs/heads/') ? ref.slice('refs/heads/'.length) : undefined;
}

/** Adds Markdown to the run's summary page, when the run has one. */
export function addSummary(run: ActionsRun, markdown: string): void {
  if (run.summary === undefined) return;
  appendFileSync(run.summary, markdown.endsWith('\n') ? markdown : `${markdown}\n`, 'utf8');
}

/** Sets a step output, which later jobs read as `steps.<id>.outputs.<name>`. */
export function setOutput(run: ActionsRun, name: string, value: string): void {
  if (run.output === undefined) return;
  // A value is one line here, so the plain form serves; nothing here writes a line break.
  appendFileSync(run.output, `${name}=${value.replace(/[\r\n]+/g, ' ')}\n`, 'utf8');
}

/**
 * A workflow command that shows a message on the run, and on a pull request's changed file
 * when it names one: https://docs.github.com/actions/reference/workflow-commands
 */
export function annotation(
  level: 'error' | 'warning' | 'notice',
  message: string,
  file?: string,
): string {
  const where = file === undefined ? '' : ` file=${commandProperty(file)}`;
  return `::${level}${where}::${commandData(message)}`;
}

/**
 * The variables that give git the token for one command, as actions/checkout gives it: an
 * `Authorization` header for the server's address, set in git's environment rather than its
 * configuration file, so nothing written to disk holds it.
 */
export function gitCredentials(run: ActionsRun): Record<string, string> {
  if (run.token === undefined) return {};
  const basic = Buffer.from(`x-access-token:${run.token}`, 'utf8').toString('base64');
  return {
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: `http.${run.server}/.extraheader`,
    GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${basic}`,
  };
}

/** The identity of the Action's own commits, for git's environment. */
export function botIdentity(): Record<string, string> {
  return {
    GIT_AUTHOR_NAME: ACTIONS_BOT.name,
    GIT_AUTHOR_EMAIL: ACTIONS_BOT.email,
    GIT_COMMITTER_NAME: ACTIONS_BOT.name,
    GIT_COMMITTER_EMAIL: ACTIONS_BOT.email,
  };
}
