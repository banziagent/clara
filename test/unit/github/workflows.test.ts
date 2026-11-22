/**
 * The workflows Clara writes, its composite action and its own workflows, read as GitHub reads
 * them (D12, D15, E2): every action pinned to a commit, every job with a timeout and only the
 * permissions it needs, a concurrency group, no checkout that keeps the token, and no expression
 * written into a script, where an input or a title could become shell.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import {
  DEFAULT_WORKFLOWS,
  WORKFLOWS,
  workflowFile,
  workflowText,
} from '../../../cli/github/setup.js';
import { PACKAGE_NAME, VERSION } from '../../../library/version.js';

const root = resolve(import.meta.dirname, '../../..');

/** A workflow expression, as written in YAML: `expression('github.token')`. */
const expression = (inside: string): string => `$\{{ ${inside} }}`;

interface Step {
  uses?: string;
  run?: string;
  with?: Record<string, unknown>;
  env?: Record<string, unknown>;
  if?: string;
}
interface Job {
  'timeout-minutes'?: number;
  needs?: string;
  permissions?: Record<string, string>;
  steps?: Step[];
  if?: string;
}
interface Workflow {
  on: Record<string, unknown>;
  permissions?: Record<string, string>;
  concurrency?: { group: string; 'cancel-in-progress': unknown };
  jobs: Record<string, Job>;
}

/** Every `uses:` line, as written, with the comment that names its version. */
function usesLines(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => /^(- )?uses:/.test(line));
}

function expectPinned(text: string): void {
  const lines = usesLines(text);
  expect(lines.length).toBeGreaterThan(0);
  for (const line of lines) {
    expect(line).toMatch(/uses: [\w.-]+\/[\w./-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/);
  }
}

/** Expressions in scripts: the one way an input or event text becomes shell. */
function expressionsInScripts(steps: Step[]): string[] {
  return steps.flatMap((step) => (step.run?.includes('${{') ? [step.run] : []));
}

const templates = WORKFLOWS.map((name) => {
  const raw = readFileSync(join(root, 'templates', 'workflows', workflowFile(name)), 'utf8');
  const text = workflowText(raw, 'main');
  return { name, raw, text, workflow: parse(text) as Workflow };
});

describe('the workflows clara github setup writes', () => {
  it('are one template for each mode, and the default is validate and sync', () => {
    expect(readdirSync(join(root, 'templates', 'workflows')).sort()).toEqual(
      WORKFLOWS.map(workflowFile).sort(),
    );
    expect(DEFAULT_WORKFLOWS).toEqual(['validate', 'sync']);
  });

  for (const { name, raw, text, workflow } of templates) {
    describe(workflowFile(name), () => {
      it('runs its own mode of this version of Clara', () => {
        expect(raw).toContain('__CLARA_VERSION__');
        expect(text).not.toMatch(/__[A-Z_]+__/);
        const runs = Object.values(workflow.jobs)
          .flatMap((job) => job.steps ?? [])
          .flatMap((step) => (step.run?.includes('npx') ? [step.run] : []));
        // One run of Clara, but for work, whose agents and push are two jobs (D-137).
        expect(runs).toHaveLength(name === 'work' ? 2 : 1);
        for (const each of runs) {
          expect(each).toMatch(
            new RegExp(
              `^npx --yes ${PACKAGE_NAME}@${VERSION.replaceAll('.', '\\.')} github action ${name}\\b`,
            ),
          );
        }
      });

      it('pins every action to a commit', () => {
        expectPinned(text);
      });

      it('grants nothing by default, and each job only what it needs, with a timeout', () => {
        expect(workflow.permissions).toEqual({});
        for (const job of Object.values(workflow.jobs)) {
          expect(job['timeout-minutes']).toBeGreaterThan(0);
          expect(job['timeout-minutes']).toBeLessThanOrEqual(60);
          expect(job.permissions).toBeDefined();
          for (const level of Object.values(job.permissions ?? {})) {
            expect(['read', 'write']).toContain(level);
          }
        }
      });

      it('has a concurrency group, so two runs never race', () => {
        expect(workflow.concurrency?.group).toMatch(/^clara-/);
      });

      it('writes no expression into a script', () => {
        for (const job of Object.values(workflow.jobs)) {
          expect(expressionsInScripts(job.steps ?? [])).toEqual([]);
        }
      });

      it('checks out without keeping the token', () => {
        const checkouts = Object.values(workflow.jobs)
          .flatMap((job) => job.steps ?? [])
          .filter((step) => step.uses?.startsWith('actions/checkout@'));
        for (const step of checkouts) expect(step.with?.['persist-credentials']).toBe(false);
      });

      it('never runs a pull request from a fork with secrets or write access', () => {
        expect(Object.keys(workflow.on)).not.toContain('pull_request_target');
      });
    });
  }

  it('only writes to the repository from the modes that commit or comment', () => {
    const writes = templates.flatMap(({ name, workflow }) =>
      Object.values(workflow.jobs).flatMap((job) =>
        Object.entries(job.permissions ?? {})
          .filter(([, level]) => level === 'write')
          .map(([scope]) => `${name}:${scope}`),
      ),
    );
    expect(writes.sort()).toEqual(
      [
        'publish:id-token',
        'publish:pages',
        // Routines commit the tickets they make to the base branch, as sync commits the board.
        'routines:contents',
        'sync:contents',
        'validate:pull-requests',
        'work:contents',
        'work:pull-requests',
      ].sort(),
    );
  });

  it('pass the secrets only to the steps that use them', () => {
    for (const { workflow } of templates) {
      for (const job of Object.values(workflow.jobs)) {
        for (const step of job.steps ?? []) {
          const secrets = Object.values(step.env ?? {}).filter(
            (value) => typeof value === 'string' && value.includes('secrets.'),
          );
          if (secrets.length > 0) expect(step.run).toBeDefined();
          expect(JSON.stringify(step.with ?? {})).not.toContain('secrets.');
        }
      }
    }
  });

  it('skip cleanly without the secret: work looks for a key before anything runs', () => {
    const work = templates.find(({ name }) => name === 'work')?.workflow as Workflow;
    const [look, ...rest] = work.jobs.work?.steps ?? [];
    expect(look?.run).toContain('::notice::Nothing was worked');
    for (const step of rest)
      expect(step.if).toMatch(/^steps\.keys\.outputs\.found == 'true'( &&|$)/);
  });

  it('run the agents where no token can write, and push from a job that runs none (D-137)', () => {
    const work = templates.find(({ name }) => name === 'work')?.workflow as Workflow;
    const agents = work.jobs.work as Job;
    const land = work.jobs.land as Job & { needs?: string };
    expect(agents.permissions).toEqual({ contents: 'read' });
    const agentSteps = agents.steps ?? [];
    for (const step of agentSteps) {
      expect(Object.keys(step.env ?? {})).not.toContain('GITHUB_TOKEN');
      expect(Object.keys(step.env ?? {})).not.toContain('GH_TOKEN');
      expect(JSON.stringify(step.with ?? {})).not.toContain('token');
    }
    const run = agentSteps.find((step) => step.run?.includes('github action work'));
    expect(run?.run).toContain('--out "$RUNNER_TEMP/clara-work"');
    const upload = agentSteps.find((step) => step.uses?.startsWith('actions/upload-artifact@'));
    expect(upload?.with?.path).toBe(`${expression('runner.temp')}/clara-work`);

    expect(land.needs).toBe('work');
    expect(land.if).toBe("needs.work.outputs.land == 'true'");
    expect(land.permissions).toEqual({ contents: 'write', 'pull-requests': 'write' });
    const landSteps = land.steps ?? [];
    // No agent is installed or keyed here, and no secret reaches it.
    expect(JSON.stringify(landSteps)).not.toMatch(/secrets\.|npm install|claude-code|codex/);
    const download = landSteps.find((step) => step.uses?.startsWith('actions/download-artifact@'));
    expect(download?.with).toEqual({
      name: 'clara-work',
      path: `${expression('runner.temp')}/clara-work`,
    });
    const push = landSteps.find((step) => step.run?.includes('github action work'));
    expect(push?.run).toMatch(/ --land "\$RUNNER_TEMP\/clara-work"$/);
    expect(push?.env).toEqual({ GITHUB_TOKEN: expression('github.token') });
  });

  it('publish after a sync only when the sync passed, on a push or by hand', () => {
    const publish = templates.find(({ name }) => name === 'publish')?.workflow as Workflow;
    expect(publish.on.workflow_run).toEqual({ workflows: ['Clara sync'], types: ['completed'] });
    const when = publish.jobs.build?.if?.replace(/\s+/g, ' ').trim();
    expect(when).toBe(
      "github.event_name != 'workflow_run' || (github.event.workflow_run.conclusion == 'success' && (github.event.workflow_run.event == 'push' || github.event.workflow_run.event == 'workflow_dispatch'))",
    );
    // Deploying needs the build, so nothing runs past a refused one.
    expect((publish.jobs.deploy as Job & { needs?: string }).needs).toBe('build');
  });

  it('quote the base branch, whatever its name', () => {
    const text = workflowText(templates[0]?.raw as string, 'release/2026.11');
    const workflow = parse(text) as Workflow;
    expect(workflow.on.pull_request).toEqual({ branches: ['release/2026.11'] });
  });
});

describe("Clara's composite action", () => {
  const text = readFileSync(join(root, 'action', 'action.yml'), 'utf8');
  const action = parse(text) as {
    inputs: Record<string, { required?: boolean; default?: string }>;
    runs: { using: string; steps: (Step & { shell?: string })[] };
  };

  it('is composite, pins its one action, and takes the mode it runs', () => {
    expect(action.runs.using).toBe('composite');
    expectPinned(text);
    expect(action.inputs.mode?.required).toBe(true);
  });

  it('runs the package by the name package.json gives it', () => {
    const named = [...text.matchAll(/npx --yes "([\w@/.-]+)@\$VERSION"/g)].map((m) => m[1]);
    expect(named).toEqual([PACKAGE_NAME]);
  });

  it('passes every input to its script through the environment', () => {
    expect(expressionsInScripts(action.runs.steps)).toEqual([]);
    const script = action.runs.steps.find((step) => step.run !== undefined);
    expect(script?.shell).toBe('bash');
    for (const input of Object.keys(action.inputs)) {
      if (input === 'node-version') continue;
      expect(JSON.stringify(script?.env)).toContain(`inputs.${input} }}`);
    }
  });
});

describe("Clara's own workflows", () => {
  const folder = join(root, '.github', 'workflows');
  for (const file of readdirSync(folder).filter((name) => name.endsWith('.yml'))) {
    it(`${file} pins its actions and gives each job a timeout and its permissions`, () => {
      const text = readFileSync(join(folder, file), 'utf8');
      const workflow = parse(text) as Workflow;
      for (const line of usesLines(text)) {
        if (line.includes('uses: ./')) continue;
        expect(line).toMatch(/uses: [\w.-]+\/[\w./-]+@[0-9a-f]{40} # v\d+(\.\d+)*$/);
      }
      expect(workflow.permissions).toBeDefined();
      for (const job of Object.values(workflow.jobs)) {
        expect(job['timeout-minutes']).toBeGreaterThan(0);
      }
      // pull_request_target runs with the base branch's token and secrets, so a workflow on it
      // must never check out, let alone run, the pull request's code.
      if (Object.keys(workflow.on).includes('pull_request_target')) {
        const steps = Object.values(workflow.jobs).flatMap((job) => job.steps ?? []);
        expect(steps.filter((step) => step.uses?.startsWith('actions/checkout@'))).toEqual([]);
        expect(steps.filter((step) => step.run !== undefined)).toEqual([]);
      }
    });
  }
});

describe("pages.yml, Clara's website", () => {
  const text = readFileSync(join(root, '.github', 'workflows', 'pages.yml'), 'utf8');
  const workflow = parse(text) as Workflow;
  const build = workflow.jobs.build;
  const deploy = workflow.jobs.deploy;
  const steps = build?.steps ?? [];
  const at = (find: (step: Step) => boolean): number => steps.findIndex(find);
  const board = at((step) => step.uses === './action');
  const site = at((step) => step.run?.trim() === 'node scripts/site.mjs _site');
  const upload = at((step) => step.uses?.startsWith('actions/upload-pages-artifact@') === true);

  it('starts by hand only, one run at a time, with no permission it does not name', () => {
    expect(Object.keys(workflow.on)).toEqual(['workflow_dispatch']);
    expect(workflow.permissions).toEqual({});
    expect(workflow.concurrency).toEqual({ group: 'pages', 'cancel-in-progress': false });
  });

  it('writes the board into board/ first, from this checkout, then builds the site around it', () => {
    expect(board).toBeGreaterThan(-1);
    expect(steps[board]?.with).toEqual({
      mode: 'publish',
      version: 'workspace',
      out: '_site/board',
    });
    expect(site).toBeGreaterThan(board);
    expect(steps[site]?.if).toBeUndefined();
    expect(upload).toBeGreaterThan(site);
    expect(expressionsInScripts(steps)).toEqual([]);
  });

  it('uploads the whole site, and only when Pages takes it', () => {
    expect(steps[upload]?.with).toEqual({ path: '_site' });
    expect(steps[upload]?.if).toBe(
      `steps.${String((steps[board] as { id?: string }).id)}.outputs.deploy == 'true'`,
    );
    expect(build?.permissions).toEqual({ contents: 'read', pages: 'read' });
    expect(deploy?.needs).toBe('build');
    expect(deploy?.if).toBe("needs.build.outputs.deploy == 'true'");
    expect(deploy?.permissions).toEqual({ pages: 'write', 'id-token': 'write' });
    expect((deploy?.steps ?? []).map((step) => step.uses?.split('@')[0])).toEqual([
      'actions/deploy-pages',
    ]);
  });

  it('builds what it uploads, and the folder is never committed', () => {
    expect(readFileSync(join(root, '.gitignore'), 'utf8').split('\n')).toContain('_site/');
    expect(readdirSync(join(root, 'site')).sort()).toEqual(['index.html', 'style.css']);
  });
});
