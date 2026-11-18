/**
 * The Action's `publish` mode (D12, D-133): the board as a static website (`clara export
 * --static`, D-132), with the sprint's badge beside it, built into a folder that the
 * workflow's next steps deploy to GitHub Pages. This mode builds; GitHub's own Pages actions
 * deploy, and only when it says `deploy` is true: Pages is on for the repository, publishing
 * from GitHub Actions, and the run is not for a pull request.
 */
import { join, relative } from 'node:path';
import { isClaraError } from '../../library/errors.js';
import { badgeSvg } from '../../library/export/badge.js';
import { makeBadge } from '../badge.js';
import { writeStaticBoard } from '../export.js';
import { writePlain } from '../inside.js';
import { plural } from '../print.js';
import type { Context } from '../run.js';
import { type ActionsRun, addSummary, annotation, setOutput } from './actions.js';
import { gitHubApi } from './api.js';
import { markdownCode } from './markdown.js';

/** Where the site is built when the workflow does not say: what Pages' upload step reads. */
export const SITE_FOLDER = '_site';

interface Pages {
  build_type?: unknown;
  html_url?: unknown;
}

/** Whether GitHub would take a deployment, and if not, why not. */
async function pagesReady(
  run: ActionsRun,
): Promise<{ deploy: true; url: string | undefined } | { deploy: false; why: string }> {
  if (run.event === 'pull_request' || run.event === 'pull_request_target') {
    return { deploy: false, why: "A pull request's board is built to check it, not published." };
  }
  if (run.token === undefined) {
    return {
      deploy: false,
      why: 'The Action has no token to ask GitHub whether Pages is on, so the site was built and not published.',
    };
  }
  let pages: Pages;
  try {
    pages = await gitHubApi(run.api, run.token).call<Pages>(
      'GET',
      `/repos/${run.repository}/pages`,
    );
  } catch (error) {
    if (!isClaraError(error) || error.code !== 'GITHUB_ERROR') throw error;
    const status = (error.details as { status?: unknown } | undefined)?.status;
    if (status === 404) {
      return {
        deploy: false,
        why: "GitHub Pages is not on for this repository, so the site was built and not published. To publish it, open the repository's Settings, then Pages, and choose GitHub Actions as the source.",
      };
    }
    return { deploy: false, why: `The site was built and not published: ${error.message}` };
  }
  if (pages.build_type !== 'workflow') {
    return {
      deploy: false,
      why: "GitHub Pages publishes this repository from a branch, so the site was built and not published. To publish it, choose GitHub Actions as the source in the repository's Settings, under Pages.",
    };
  }
  return { deploy: true, url: typeof pages.html_url === 'string' ? pages.html_url : undefined };
}

export async function publish(
  context: Context,
  run: ActionsRun,
  input: Record<string, unknown>,
): Promise<number> {
  const out = typeof input.out === 'string' && input.out.trim() !== '' ? input.out : SITE_FOLDER;
  const site = await writeStaticBoard(context, out);
  const badge = await makeBadge(context, undefined);
  await writePlain(join(site.folder, 'badge.svg'), badgeSvg(badge), join(out, 'badge.svg'));
  const ready = await pagesReady(run);

  const folder = relative(context.place.root, site.folder).split('\\').join('/');
  setOutput(run, 'deploy', String(ready.deploy));
  setOutput(run, 'path', folder);
  const summary = [
    '### Clara publish',
    '',
    `Built the board into ${markdownCode(folder)}: ${plural(site.tickets, 'ticket')}, as it stands at ${site.at}${site.commit === undefined ? '' : `, at commit ${markdownCode(site.commit.slice(0, 7))}`}. The badge says ${markdownCode(`${badge.label}: ${badge.value}`)}.`,
    '',
    ready.deploy
      ? `The next steps publish it to GitHub Pages${ready.url === undefined ? '' : `, at ${ready.url}`}.`
      : ready.why,
  ];
  addSummary(run, summary.join('\n'));

  if (context.globals.json) {
    context.json({
      folder: site.folder,
      at: site.at,
      commit: site.commit ?? null,
      tickets: site.tickets,
      badge: { label: badge.label, value: badge.value },
      deploy: ready.deploy,
      ...(ready.deploy ? { url: ready.url ?? null } : { why: ready.why }),
    });
    return 0;
  }
  context.out([
    `Built the board into ${folder}: ${plural(site.tickets, 'ticket')}, and its badge: ${badge.label}: ${badge.value}.`,
    ready.deploy
      ? `GitHub Pages is on; the next steps publish it${ready.url === undefined ? '' : ` to ${ready.url}`}.`
      : annotation('notice', ready.why),
  ]);
  return 0;
}
