/**
 * The few calls the Action makes to GitHub's REST API (D-133), with the run's own token, over
 * `fetch`. The token goes in the `Authorization` header and nowhere else: never in an address,
 * never in a message, never printed. Each call has a time limit, so a GitHub that does not
 * answer ends the step rather than hanging it until the job's own limit.
 */
import { fail } from '../../library/errors.js';
import { VERSION } from '../../library/version.js';

/** How long one call may take. */
const CALL_MS = 30_000;
/** The most of an answer read. Every answer the Action asks for is far smaller. */
const ANSWER_CAP = 4 * 1024 * 1024;

export type Fetch = typeof fetch;

export interface GitHubApi {
  /** Calls `path` (such as `/repos/acme/app/pulls/3`) and gives back the answer's JSON. */
  call<T = unknown>(method: 'GET' | 'POST' | 'PATCH', path: string, body?: unknown): Promise<T>;
}

/**
 * Whether an address may be sent something: https, or plain http to this machine only, which
 * never leaves it, as a local stand-in for GitHub or a webhook does.
 */
export function safeAddress(text: string): URL | undefined {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return undefined;
  }
  if (url.username !== '' || url.password !== '') return undefined;
  if (url.protocol === 'https:') return url;
  const local = ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname);
  return url.protocol === 'http:' && local ? url : undefined;
}

/** GitHub's own words when it refuses, which never hold the token. */
async function said(response: Response): Promise<string> {
  const text = await response.text().catch(() => '');
  try {
    const message = (JSON.parse(text) as { message?: unknown }).message;
    if (typeof message === 'string' && message !== '') return message.slice(0, 300);
  } catch {
    // Not JSON: a proxy's page, say. Its status says enough.
  }
  return response.statusText || 'no reason given';
}

export function gitHubApi(base: string, token: string, fetcher: Fetch = fetch): GitHubApi {
  const root = safeAddress(base);
  if (root === undefined) {
    throw fail(
      'INVALID_INPUT',
      "GitHub's API address must be https, so the token is never sent in the clear.",
      'GITHUB_API_URL comes from GitHub Actions; a workflow should not set it.',
    );
  }
  const prefix = root.href.replace(/\/+$/, '');
  return {
    async call<T>(method: 'GET' | 'POST' | 'PATCH', path: string, body?: unknown): Promise<T> {
      if (!path.startsWith('/') || path.startsWith('//')) {
        throw fail(
          'INTERNAL',
          `A GitHub API path must start with one /: ${path}`,
          'This is a bug in Clara.',
        );
      }
      let response: Response;
      try {
        response = await fetcher(`${prefix}${path}`, {
          method,
          headers: {
            accept: 'application/vnd.github+json',
            authorization: `Bearer ${token}`,
            'user-agent': `clara/${VERSION}`,
            'x-github-api-version': '2022-11-28',
            ...(body !== undefined && { 'content-type': 'application/json' }),
          },
          ...(body !== undefined && { body: JSON.stringify(body) }),
          redirect: 'error',
          signal: AbortSignal.timeout(CALL_MS),
        });
      } catch (error) {
        const timedOut = (error as Error).name === 'TimeoutError';
        throw fail(
          'GITHUB_ERROR',
          timedOut
            ? `GitHub did not answer ${method} ${path} within ${CALL_MS / 1000} s.`
            : `GitHub could not be reached for ${method} ${path}: ${(error as Error).message}`,
          'Run the workflow again; if it keeps failing, see https://www.githubstatus.com.',
          { method, path },
        );
      }
      if (!response.ok) {
        const reason = await said(response);
        throw fail(
          'GITHUB_ERROR',
          `GitHub refused ${method} ${path} with ${response.status}: ${reason}`,
          response.status === 403 || response.status === 404
            ? "Give the workflow's job the permission this needs, as the workflows `clara github setup` writes do, and check the repository's Actions settings allow it."
            : 'Run the workflow again; if it keeps failing, see https://www.githubstatus.com.',
          { method, path, status: response.status },
        );
      }
      const length = Number(response.headers.get('content-length') ?? '0');
      if (length > ANSWER_CAP) {
        throw fail(
          'GITHUB_ERROR',
          `GitHub's answer to ${method} ${path} is too large to read.`,
          'Run the workflow again; if it keeps failing, see https://www.githubstatus.com.',
        );
      }
      const text = await response.text();
      if (text.length > ANSWER_CAP) {
        throw fail(
          'GITHUB_ERROR',
          `GitHub's answer to ${method} ${path} is too large to read.`,
          'Run the workflow again; if it keeps failing, see https://www.githubstatus.com.',
        );
      }
      return (text === '' ? undefined : JSON.parse(text)) as T;
    },
  };
}
