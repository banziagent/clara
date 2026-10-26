/**
 * Ticket text is written by agents and strangers, so the page treats it as hostile (SPEC D15).
 * A ticket full of the usual tricks is added with the CLI, as anyone with push access could,
 * and opened: nothing in it runs, no link in it goes anywhere but the web or mail, nothing
 * loads from another host, and its task boxes still tick into the file.
 */
import type { Page } from '@playwright/test';
import { card, expect, test, ticketOnDisk } from './clara.js';

/** Each line tries to run script, or to leave the page by a link that is not the web. */
const HOSTILE = `Pay the refund back to the card it came from.

[a script link](javascript:window.__ran='javascript')
[a vbscript link](vbscript:msgbox(1))
[a data link](data:text/html,<script>window.__ran='data'</script>)
[an encoded link](&#106;avascript:window.__ran='encoded')
[a spaced link]( javascript:window.__ran='spaced')
[the refund docs](https://example.com/refunds "Refunds")

<img src=x onerror="window.__ran='img'">
<svg onload="window.__ran='svg'"></svg>
<script>window.__ran='script'</script>
<a href="javascript:window.__ran='raw'">a raw link</a>
<iframe src="https://example.com"></iframe>

![a tracking pixel](https://example.com/pixel.png)

- [ ] Refund the card
- [x] Email the customer
`;

const TITLE = `Refund <img src=x onerror="window.__ran='title'"> in full`;

/** Requests the page made to anywhere but the server it came from. */
function elsewhere(page: Page, link: string): string[] {
  const home = new URL(link).origin;
  const away: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).origin !== home) away.push(request.url());
  });
  return away;
}

test('hostile ticket text runs nothing, links only to the web, and its boxes still tick', async ({
  page,
  board,
}) => {
  const dialogs: string[] = [];
  page.on('dialog', (dialog) => {
    dialogs.push(dialog.message());
    void dialog.dismiss();
  });
  const away = elsewhere(page, board.link);
  const id = board.clara(['add', TITLE, '-d', HOSTILE, '--sprint', '1', '--quiet'], 'agent:codex');
  expect(id.trim()).toBe('PAY-13');

  await board.open(page, 'board');
  await expect(card(page, 'PAY-13')).toContainText(`<img src=x onerror=`);
  await card(page, 'PAY-13').click();
  const panel = page.getByRole('complementary', { name: /PAY-13/ });
  const prose = panel.locator('.prose').filter({ hasText: 'Pay the refund back' });
  // Drawn by the renderer, not shown as written while it loads.
  await expect(prose.getByRole('checkbox', { name: 'Refund the card' })).toBeVisible();

  // Raw HTML is shown as its text; none of it became an element.
  await expect(prose).toContainText(`<img src=x onerror="window.__ran='img'">`);
  await expect(prose).toContainText(`<script>window.__ran='script'</script>`);
  await expect(prose.locator('script, img, svg, iframe, object, embed, style')).toHaveCount(0);

  // A link that is not the web or mail is its words, not a link.
  for (const words of [
    'a script link',
    'a vbscript link',
    'a data link',
    'an encoded link',
    'a spaced link',
    'a raw link',
  ]) {
    await expect(prose, words).toContainText(words);
    await expect(prose.getByRole('link', { name: words }), words).toHaveCount(0);
  }
  // The links that are left go to the web, in a new tab, with no opener and no referrer.
  const links = await prose.locator('a').evaluateAll((anchors) =>
    anchors.map((a) => ({
      href: a.getAttribute('href'),
      target: a.getAttribute('target'),
      rel: a.getAttribute('rel'),
      text: a.textContent,
    })),
  );
  expect(links).toEqual([
    {
      href: 'https://example.com/refunds',
      target: '_blank',
      rel: 'noopener noreferrer',
      text: 'the refund docs',
    },
    {
      href: 'https://example.com/pixel.png',
      target: '_blank',
      rel: 'noopener noreferrer',
      text: 'a tracking pixel',
    },
  ]);

  // Clicking what looks like a link does nothing; nothing ran, nothing asked, nothing loaded.
  await prose.getByText('a script link').click();
  expect(await page.evaluate(() => (window as { __ran?: string }).__ran)).toBeUndefined();
  expect(dialogs).toEqual([]);
  expect(away).toEqual([]);

  // The boxes are real checkboxes, in the text's order, and ticking one ticks it in the file.
  await expect(prose.getByRole('checkbox', { name: 'Email the customer' })).toBeChecked();
  await prose.getByRole('checkbox', { name: 'Refund the card' }).check();
  await expect
    .poll(() => ticketOnDisk(board, 'PAY-13').body)
    .toContain('- [x] Refund the card\n- [x] Email the customer');
  expect(ticketOnDisk(board, 'PAY-13').body).toContain(`<script>window.__ran='script'</script>`);
});

test('a hostile comment arriving live runs nothing either', async ({ page, board }) => {
  const dialogs: string[] = [];
  page.on('dialog', (dialog) => {
    dialogs.push(dialog.message());
    void dialog.dismiss();
  });
  await board.open(page, 'ticket/PAY-7');
  const panel = page.getByRole('complementary', { name: /PAY-7/ });
  await expect(panel).toContainText('Refund webhooks update the order');

  board.clara(
    [
      'comment',
      'PAY-7',
      `Done, see [the run](javascript:window.__ran='comment') <img src=x onerror="window.__ran='comment-img'">`,
    ],
    'agent:codex',
  );
  await expect(panel).toContainText('Done, see the run');
  await expect(panel).toContainText(`<img src=x onerror=`);
  await expect(panel.getByRole('link', { name: 'the run' })).toHaveCount(0);
  expect(await page.evaluate(() => (window as { __ran?: string }).__ran)).toBeUndefined();
  expect(dialogs).toEqual([]);
});

test('the page is served with a strict content security policy', async ({ page, board }) => {
  const response = await page.goto(board.link);
  const policy = response?.headers()['content-security-policy'] ?? '';
  expect(policy).toContain("default-src 'none'");
  expect(policy).toContain("script-src 'self'");
  expect(policy).not.toContain('unsafe-inline');
  expect(policy).not.toContain('unsafe-eval');
  expect(policy).toContain("frame-ancestors 'none'");

  // Script put into the page by hand is refused by the policy, not only by the renderer.
  await expect(page.locator('.connection-live')).toBeAttached();
  const refused = await page.evaluate(
    () =>
      new Promise<boolean>((done) => {
        document.addEventListener('securitypolicyviolation', () => done(true), { once: true });
        const script = document.createElement('script');
        script.textContent = "window.__ran = 'inline'";
        document.body.append(script);
        setTimeout(() => done(false), 1000);
      }),
  );
  expect(refused).toBe(true);
  expect(await page.evaluate(() => (window as { __ran?: string }).__ran)).toBeUndefined();
});
