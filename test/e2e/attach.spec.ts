/**
 * Attachments (D14): an image pasted into a comment, or dropped into a description, is saved
 * under the ticket by the real server, and the Markdown put where the cursor was shows it once
 * the text is saved. The image comes from Clara's own server, with the key, and nothing loads
 * from anywhere else.
 */
import type { Locator, Page } from '@playwright/test';
import { PNG_BASE64 } from '../helpers/images.js';
import { expect, test, toasts } from './clara.js';

/** Puts a one-pixel PNG on the clipboard of a paste, or in the hand of a drop, on `box`. */
async function give(box: Locator, how: 'paste' | 'drop', name = 'image.png'): Promise<void> {
  await box.evaluate(
    (element, { data, how, name }) => {
      const bytes = Uint8Array.from(atob(data), (char) => char.charCodeAt(0));
      const transfer = new DataTransfer();
      transfer.items.add(new File([bytes], name, { type: 'image/png' }));
      const event =
        how === 'paste'
          ? new ClipboardEvent('paste', {
              clipboardData: transfer,
              bubbles: true,
              cancelable: true,
            })
          : new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true });
      element.dispatchEvent(event);
    },
    { data: PNG_BASE64, how, name },
  );
}

/** Requests the page made to anywhere but the server it came from. */
function elsewhere(page: Page, link: string): string[] {
  const home = new URL(link).origin;
  const away: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.protocol !== 'blob:' && url.origin !== home) away.push(request.url());
  });
  return away;
}

/** Whether the image has been drawn from real bytes: a broken one has no natural width. */
const drawn = (image: Locator) =>
  image.evaluate((element) => (element as HTMLImageElement).naturalWidth);

test('an image pasted into a comment is attached, and shows in the timeline', async ({
  page,
  board,
}) => {
  const away = elsewhere(page, board.link);
  await board.open(page, 'ticket/PAY-4');
  const comment = page.getByLabel('Comment on PAY-4');
  await comment.fill('Here it fails: ');
  await give(comment, 'paste', 'Screen Shot.png');
  await expect(comment).toHaveValue(
    'Here it fails: ![screen-shot](attachments/PAY-4/screen-shot.png)',
  );
  await comment.press('ControlOrMeta+Enter');
  await expect(toasts(page)).toContainText('Commented on PAY-4.');

  const panel = page.getByRole('complementary', { name: /PAY-4/ });
  const image = panel.locator('.timeline img.attachment');
  await expect(image).toHaveAttribute('alt', 'screen-shot');
  await expect(image).toHaveAttribute('src', /^blob:/);
  await expect.poll(() => drawn(image)).toBe(1);

  // A teammate at the terminal sees it was attached.
  expect(board.clara(['log', 'PAY-4'])).toContain('attached screen-shot.png');
  expect(away).toEqual([]);
});

test('an image dropped into a description shows once the description is saved', async ({
  page,
  board,
}) => {
  await board.open(page, 'ticket/PAY-4');
  const panel = page.getByRole('complementary', { name: /PAY-4/ });
  await panel.getByRole('button', { name: /^(?:Edit|Write)$/ }).click();
  const box = page.getByLabel('Description of PAY-4, in Markdown');
  await box.press('ControlOrMeta+End');
  await give(box, 'drop', 'chart.png');
  await expect(box).toHaveValue(/!\[chart\]\(attachments\/PAY-4\/chart\.png\)/);
  await panel.getByRole('button', { name: 'Save' }).click();

  const image = panel.locator('.prose img.attachment[alt="chart"]');
  await expect(image).toHaveAttribute('src', /^blob:/);
  await expect.poll(() => drawn(image)).toBe(1);
});

test('the image route sends the checked type, nosniff, and nothing without the key', async ({
  page,
  board,
}) => {
  await board.open(page, 'ticket/PAY-4');
  const comment = page.getByLabel('Comment on PAY-4');
  await give(comment, 'paste');
  await expect(comment).toHaveValue('![image](attachments/PAY-4/image.png)');

  const origin = new URL(board.link).origin;
  const bare = await page.request.get(`${origin}/api/attachments/PAY-4/image.png`);
  expect(bare.status()).toBe(401);
  const key = new URL(board.link).hash.replace(/^#key=/, '');
  const keyed = await page.request.get(`${origin}/api/attachments/PAY-4/image.png`, {
    headers: { 'X-Clara-Key': key },
  });
  expect(keyed.status()).toBe(200);
  expect(keyed.headers()['content-type']).toBe('image/png');
  expect(keyed.headers()['x-content-type-options']).toBe('nosniff');
  expect(keyed.headers()['content-disposition']).toBe('inline; filename="image.png"');
});
