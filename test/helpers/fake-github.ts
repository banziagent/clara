/**
 * A fake GitHub for the hosted board's tests (M8): the parts of the REST API the GitHub
 * storage adapter, the sign-in and the hosted app use, answering a `fetch` in memory. Objects
 * are hashed as git hashes them, so commits, trees and blobs behave as GitHub's do: written
 * once, named by their content. The branch moves only as a fast-forward unless forced, which
 * is what makes racing commits safe, and it answers with an ETag and 304 as GitHub does.
 *
 * Tokens are people: each names a login and what it may do in each repository. A repository
 * a token cannot read answers 404, as GitHub's private repositories do.
 */
import { createHash } from 'node:crypto';

type Mode = '100644' | '100755' | '040000' | '120000';
interface TreeItem {
  name: string;
  mode: Mode;
  sha: string;
}
type GitObject =
  | { type: 'blob'; bytes: Uint8Array }
  | { type: 'tree'; items: TreeItem[] }
  | { type: 'commit'; tree: string; parents: string[]; message: string; author: string };

export interface FakeUser {
  login: string;
  id: number;
  name?: string;
  /** Repositories it may read, `owner/name`. */
  read: string[];
  /** Repositories it may write. */
  write: string[];
}

interface Repo {
  private: boolean;
  defaultBranch: string;
  refs: Map<string, string>;
  /** Branches nobody may push to through the API, as branch protection or a ruleset does. */
  protected: Set<string>;
}

export interface FakeGitHub {
  /** Answers as GitHub's API would, for `https://api.github.com/...` and the OAuth endpoints. */
  fetch: typeof fetch;
  /** Makes a repository whose default branch holds `files` in one commit. */
  repo(
    name: string,
    files?: Record<string, string>,
    options?: { private?: boolean; branch?: string },
  ): void;
  /** Adds a person and returns the token that acts as them. */
  user(user: FakeUser): string;
  /** The files of a branch, as text, by their path in the repository. */
  files(name: string, branch?: string): Record<string, string>;
  /** Commits `files` (null removes) on top of a branch, as a push from elsewhere would. */
  push(
    name: string,
    files: Record<string, string | null>,
    message?: string,
    branch?: string,
  ): string;
  /** The branch's commits, newest first, with who made them and their message. */
  log(name: string, branch?: string): { sha: string; message: string; author: string }[];
  /** Every request so far, as `METHOD path`, with whether it was answered from an ETag. */
  readonly requests: { method: string; path: string; status: number; auth: string | null }[];
  /**
   * How many requests the quota counted, as GitHub counts them: a 304 is free only to a
   * request that sent a token.
   */
  counted(): number;
  /** Protects a branch, so moving it answers 422 as GitHub does. */
  protect(name: string, branch?: string): void;
  /** Makes every later request answer 403 with the rate limit spent, until `restore`. */
  limit(reset: number): void;
  restore(): void;
  /** OAuth: the codes the authorize page handed out, and the app it trusts. */
  oauth: { clientId: string; clientSecret: string; codes: Map<string, string> };
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function hash(type: string, body: Uint8Array): string {
  return createHash('sha1').update(`${type} ${body.length}\0`).update(body).digest('hex');
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...headers },
  });
}

export function fakeGitHub(): FakeGitHub {
  const objects = new Map<string, GitObject>();
  const repos = new Map<string, Repo>();
  const tokens = new Map<string, FakeUser>();
  const requests: FakeGitHub['requests'] = [];
  let limited: number | undefined;
  let clock = 0;
  const oauth = {
    clientId: 'Iv1.fakeclient',
    clientSecret: 'fake-secret',
    codes: new Map<string, string>(),
  };

  const put = (object: GitObject): string => {
    let body: Uint8Array;
    if (object.type === 'blob') body = object.bytes;
    else if (object.type === 'tree') {
      const parts: Uint8Array[] = [];
      for (const item of [...object.items].sort((a, b) => (a.name < b.name ? -1 : 1))) {
        parts.push(
          encoder.encode(`${item.mode === '040000' ? '40000' : item.mode} ${item.name}\0`),
        );
        parts.push(Buffer.from(item.sha, 'hex'));
      }
      body = Buffer.concat(parts);
    } else {
      clock += 1;
      body = encoder.encode(
        `tree ${object.tree}\n${object.parents.map((p) => `parent ${p}\n`).join('')}author ${object.author} ${clock}\n\n${object.message}`,
      );
    }
    const sha = hash(object.type, body);
    objects.set(sha, object);
    return sha;
  };

  const treeOf = (sha: string) => {
    const object = objects.get(sha);
    if (object?.type !== 'tree') throw new Error(`not a tree: ${sha}`);
    return object;
  };

  /** A new tree: `base` with each path set to a blob sha, or removed for null. */
  const edit = (base: string | undefined, changes: Map<string, string | null>): string => {
    const items = new Map(
      (base === undefined ? [] : treeOf(base).items).map((item) => [item.name, item]),
    );
    const nested = new Map<string, Map<string, string | null>>();
    for (const [path, sha] of changes) {
      const [first, ...rest] = path.split('/') as [string, ...string[]];
      if (rest.length === 0) {
        if (sha === null) items.delete(first);
        else items.set(first, { name: first, mode: '100644', sha });
      } else {
        const inner = nested.get(first) ?? new Map();
        inner.set(rest.join('/'), sha);
        nested.set(first, inner);
      }
    }
    for (const [name, inner] of nested) {
      const existing = items.get(name);
      const sub = edit(existing?.mode === '040000' ? existing.sha : undefined, inner);
      if (treeOf(sub).items.length === 0) items.delete(name);
      else items.set(name, { name, mode: '040000', sha: sub });
    }
    return put({ type: 'tree', items: [...items.values()] });
  };

  const walk = (
    tree: string,
    prefix = '',
  ): { path: string; mode: Mode; type: string; sha: string }[] =>
    treeOf(tree).items.flatMap((item) => {
      const path = `${prefix}${item.name}`;
      const entry = {
        path,
        mode: item.mode,
        type: item.mode === '040000' ? 'tree' : 'blob',
        sha: item.sha,
      };
      return item.mode === '040000' ? [entry, ...walk(item.sha, `${path}/`)] : [entry];
    });

  const commitFiles = (
    name: string,
    files: Record<string, string | null>,
    message: string,
    branch: string,
    author = 'someone',
  ): string => {
    const repo = repos.get(name) as Repo;
    const parent = repo.refs.get(branch);
    const base = parent === undefined ? undefined : (objects.get(parent) as { tree: string }).tree;
    const changes = new Map<string, string | null>();
    for (const [path, text] of Object.entries(files)) {
      changes.set(path, text === null ? null : put({ type: 'blob', bytes: encoder.encode(text) }));
    }
    const sha = put({
      type: 'commit',
      tree: edit(base, changes),
      parents: parent ? [parent] : [],
      message,
      author,
    });
    repo.refs.set(branch, sha);
    return sha;
  };

  const handle = async (url: URL, init: RequestInit, auth: string | null): Promise<Response> => {
    const method = (init.method ?? 'GET').toUpperCase();
    const user = auth?.startsWith('Bearer ') ? tokens.get(auth.slice(7)) : undefined;

    if (url.hostname === 'github.com' && url.pathname === '/login/oauth/access_token') {
      const form = new URLSearchParams(typeof init.body === 'string' ? init.body : '');
      const code = form.get('code') ?? '';
      const token = oauth.codes.get(code);
      if (
        form.get('client_id') !== oauth.clientId ||
        form.get('client_secret') !== oauth.clientSecret ||
        token === undefined
      ) {
        return json({ error: 'bad_verification_code' });
      }
      oauth.codes.delete(code);
      return json({ access_token: token, token_type: 'bearer', scope: 'repo' });
    }
    // The API takes JSON; only the token exchange above takes a form.
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
    if (auth !== null && user === undefined) return json({ message: 'Bad credentials' }, 401);
    if (url.pathname === '/user') {
      if (user === undefined) return json({ message: 'Requires authentication' }, 401);
      return json({ login: user.login, id: user.id, name: user.name ?? null });
    }
    const match = /^\/repos\/([^/]+\/[^/]+)(\/.*)?$/.exec(url.pathname);
    if (match === null) return json({ message: 'Not Found' }, 404);
    const name = match[1] as string;
    const route = match[2] ?? '';
    const repo = repos.get(name);
    const canRead =
      repo !== undefined &&
      (!repo.private ||
        (user?.read.includes(name) ?? false) ||
        (user?.write.includes(name) ?? false));
    if (!canRead) return json({ message: 'Not Found' }, 404);
    const canWrite = user?.write.includes(name) ?? false;
    if (method !== 'GET' && !canWrite) {
      return json(
        {
          message:
            user === undefined
              ? 'Requires authentication'
              : 'Resource not accessible by personal access token',
        },
        user === undefined ? 401 : 403,
      );
    }

    if (route === '' && method === 'GET') {
      return json({
        full_name: name,
        private: repo.private,
        default_branch: repo.defaultBranch,
        permissions: { pull: true, push: canWrite, admin: false },
      });
    }
    const ref = /^\/git\/refs?\/heads\/(.+)$/.exec(route);
    if (ref !== null) {
      const branch = decodeURIComponent(ref[1] as string);
      const sha = repo.refs.get(branch);
      if (method === 'GET') {
        if (sha === undefined) return json({ message: 'Not Found' }, 404);
        const etag = `W/"${sha}"`;
        if (init.headers && new Headers(init.headers).get('if-none-match') === etag) {
          return new Response(null, { status: 304, headers: { etag } });
        }
        return json({ ref: `refs/heads/${branch}`, object: { sha, type: 'commit' } }, 200, {
          etag,
        });
      }
      if (method === 'PATCH') {
        if (repo.protected.has(branch)) {
          return json({ message: `Protected branch update failed for refs/heads/${branch}.` }, 422);
        }
        const next = body?.sha as string;
        if (objects.get(next)?.type !== 'commit')
          return json({ message: 'Object does not exist' }, 422);
        // A fast-forward only: the branch's commit must be an ancestor of the new one.
        const ancestors = new Set<string>();
        const pending = [next];
        while (pending.length > 0) {
          const at = pending.pop() as string;
          if (ancestors.has(at)) continue;
          ancestors.add(at);
          pending.push(...((objects.get(at) as { parents?: string[] }).parents ?? []));
        }
        if (body?.force !== true && sha !== undefined && !ancestors.has(sha)) {
          return json({ message: 'Update is not a fast forward' }, 422);
        }
        repo.refs.set(branch, next);
        return json({ ref: `refs/heads/${branch}`, object: { sha: next, type: 'commit' } });
      }
    }
    const object = /^\/git\/(commits|trees|blobs)\/([0-9a-f]{40})$/.exec(route);
    if (object !== null && method === 'GET') {
      const found = objects.get(object[2] as string);
      const kind = object[1]?.slice(0, -1);
      if (found === undefined || found.type !== kind) return json({ message: 'Not Found' }, 404);
      if (found.type === 'blob') {
        return json({
          sha: object[2],
          size: found.bytes.length,
          encoding: 'base64',
          content: Buffer.from(found.bytes)
            .toString('base64')
            .replace(/(.{60})/g, '$1\n'),
        });
      }
      if (found.type === 'commit') {
        return json({
          sha: object[2],
          tree: { sha: found.tree },
          parents: found.parents.map((sha) => ({ sha })),
          message: found.message,
        });
      }
      const entries =
        url.searchParams.get('recursive') === '1'
          ? walk(object[2] as string)
          : found.items.map((item) => ({
              path: item.name,
              mode: item.mode,
              type: item.mode === '040000' ? 'tree' : 'blob',
              sha: item.sha,
            }));
      return json({ sha: object[2], tree: entries, truncated: false });
    }
    if (route === '/git/blobs' && method === 'POST') {
      const bytes =
        body?.encoding === 'base64'
          ? new Uint8Array(Buffer.from(body.content, 'base64'))
          : encoder.encode(body?.content ?? '');
      return json({ sha: put({ type: 'blob', bytes }) }, 201);
    }
    if (route === '/git/trees' && method === 'POST') {
      const changes = new Map<string, string | null>();
      for (const entry of body?.tree ?? []) {
        if (entry.content !== undefined)
          changes.set(entry.path, put({ type: 'blob', bytes: encoder.encode(entry.content) }));
        else if (entry.sha === null) changes.set(entry.path, null);
        else {
          if (objects.get(entry.sha)?.type !== 'blob')
            return json({ message: 'tree.sha is not a blob' }, 422);
          changes.set(entry.path, entry.sha);
        }
      }
      if (body?.base_tree !== undefined && objects.get(body.base_tree)?.type !== 'tree')
        return json({ message: 'base_tree is not a tree' }, 422);
      return json({ sha: edit(body?.base_tree, changes) }, 201);
    }
    if (route === '/git/commits' && method === 'POST') {
      if (objects.get(body?.tree)?.type !== 'tree')
        return json({ message: 'tree is not a tree' }, 422);
      const sha = put({
        type: 'commit',
        tree: body.tree,
        parents: body.parents ?? [],
        message: body.message ?? '',
        author: user?.login ?? 'nobody',
      });
      return json({ sha }, 201);
    }
    return json({ message: 'Not Found' }, 404);
  };

  const fake: FakeGitHub = {
    requests,
    oauth,
    async fetch(input, init = {}) {
      const url = new URL(
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
      );
      const auth = new Headers(init.headers).get('authorization');
      if (url.hostname !== 'api.github.com' && url.hostname !== 'github.com') {
        throw new TypeError(`The fake GitHub was asked for ${url.hostname}`);
      }
      await Promise.resolve();
      let response: Response;
      if (limited !== undefined && url.hostname === 'api.github.com') {
        response = json({ message: 'API rate limit exceeded' }, 403, {
          'x-ratelimit-remaining': '0',
          'x-ratelimit-reset': String(limited),
        });
      } else {
        response = await handle(url, init, auth);
      }
      requests.push({
        method: (init.method ?? 'GET').toUpperCase(),
        path: `${url.pathname}${url.search}`,
        status: response.status,
        auth,
      });
      return response;
    },
    repo(name, files = {}, options = {}) {
      const branch = options.branch ?? 'main';
      repos.set(name, {
        private: options.private ?? true,
        defaultBranch: branch,
        refs: new Map(),
        protected: new Set(),
      });
      commitFiles(name, { 'README.md': `# ${name}\n`, ...files }, 'first commit', branch);
    },
    user(user) {
      const token = `ghu_${user.login}_${tokens.size + 1}`;
      tokens.set(token, user);
      return token;
    },
    files(name, branch) {
      const repo = repos.get(name) as Repo;
      const commit = objects.get(repo.refs.get(branch ?? repo.defaultBranch) as string) as {
        tree: string;
      };
      const out: Record<string, string> = {};
      for (const entry of walk(commit.tree)) {
        if (entry.type === 'blob')
          out[entry.path] = decoder.decode((objects.get(entry.sha) as { bytes: Uint8Array }).bytes);
      }
      return out;
    },
    push(name, files, message = 'pushed', branch) {
      const repo = repos.get(name) as Repo;
      return commitFiles(name, files, message, branch ?? repo.defaultBranch);
    },
    log(name, branch) {
      const repo = repos.get(name) as Repo;
      const out: { sha: string; message: string; author: string }[] = [];
      let at = repo.refs.get(branch ?? repo.defaultBranch);
      while (at !== undefined) {
        const commit = objects.get(at) as { message: string; author: string; parents: string[] };
        out.push({ sha: at, message: commit.message, author: commit.author });
        at = commit.parents[0];
      }
      return out;
    },
    counted() {
      return requests.filter(
        (request) =>
          (request.status !== 304 || request.auth === null) && !request.path.startsWith('/login/'),
      ).length;
    },
    protect(name, branch) {
      const repo = repos.get(name) as Repo;
      repo.protected.add(branch ?? repo.defaultBranch);
    },
    limit(reset) {
      limited = reset;
    },
    restore() {
      limited = undefined;
    },
  };
  return fake;
}
