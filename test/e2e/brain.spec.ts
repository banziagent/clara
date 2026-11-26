/**
 * The second brain (D-165): every note in `.clara` as a graph with a file tree beside it, a note
 * opened from the tree, read with its links, edited as Markdown with Code and Preview, and saved
 * to the file, with the new link in the graph straight after.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, seriousViolations, test, toasts } from './clara.js';

test('a note is found in the tree, read, edited with a preview and saved to its file', async ({
  page,
  board,
}) => {
  await board.open(page, 'board');
  await page.keyboard.press('g');
  await page.keyboard.press('m');
  await expect(page.locator('#clara-main')).toHaveAccessibleName('Brain');
  await expect(page.locator('#clara-main [aria-busy="true"]')).toHaveCount(0);

  // The graph is a picture; the tree is the way to every note it draws.
  const tree = page.getByRole('navigation', { name: 'Notes' });
  await expect(page.getByRole('img', { name: /The second brain of Payments/ })).toBeVisible();
  const docs = tree.getByRole('button', { name: /^docs/ });
  await expect(docs).toHaveAttribute('aria-expanded', 'false');
  await docs.click();
  await expect(docs).toHaveAttribute('aria-expanded', 'true');
  await tree.getByRole('link', { name: 'conventions' }).click();
  await expect(page).toHaveURL(/#\/brain\?note=docs(%2F|\/)conventions\.md$/);

  const note = page.getByRole('complementary', { name: /^Note: / });
  await expect(note).toBeVisible();
  await expect(tree.getByRole('link', { name: 'conventions' })).toHaveAttribute(
    'aria-current',
    'page',
  );

  // Edit shows the Markdown; Preview draws it, with a wikilink to a ticket's note.
  await note.getByRole('button', { name: 'Edit' }).click();
  const code = page.getByRole('textbox', { name: 'Markdown of docs/conventions.md' });
  await expect(code).toBeFocused();
  await code.press('ControlOrMeta+End');
  await code.pressSequentially('\n\nThe vault client is [[PAY-3]].\n');
  await expect(page.getByText('Not saved')).toBeVisible();
  await page.getByRole('tab', { name: 'Preview' }).click();
  await expect(page.getByRole('tab', { name: 'Preview' })).toHaveAttribute('aria-selected', 'true');
  const preview = page.getByRole('tabpanel');
  await expect(preview.getByRole('link', { name: 'PAY-3' })).toBeVisible();
  expect(await seriousViolations(page), 'the note being edited').toEqual([]);

  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(toasts(page)).toContainText('Note saved.');
  const saved = readFileSync(join(board.dir, '.clara', 'docs', 'conventions.md'), 'utf8');
  expect(saved).toContain('The vault client is [[PAY-3]].');

  // Read again: the link is listed, and goes to the ticket's note.
  const links = note.getByRole('region', { name: 'Links to' });
  await expect(links.getByRole('link', { name: /tickets\/PAY-3\.md/ })).toBeVisible();
  await links.getByRole('link', { name: /tickets\/PAY-3\.md/ }).click();
  await expect(page).toHaveURL(/note=tickets(%2F|\/)PAY-3\.md$/);
  await expect(page.getByRole('button', { name: 'Open PAY-3' })).toBeVisible();
});

test('finding notes narrows the tree, and a kind of note can be hidden', async ({
  page,
  board,
}) => {
  await board.open(page, 'brain');
  const tree = page.getByRole('navigation', { name: 'Notes' });
  await expect(tree).toBeVisible();
  await page.getByRole('searchbox', { name: 'Find notes' }).fill('refunds');
  await expect(page.locator('.brain-count')).toContainText(/^\d+ of \d+ notes$/);
  await expect(tree.getByRole('link', { name: 'refunds-spec' })).toBeVisible();
  await expect(tree.getByRole('link', { name: 'conventions' })).toHaveCount(0);

  const tickets = page.getByRole('button', { name: /^Tickets/ });
  await expect(tickets).toHaveAttribute('aria-pressed', 'true');
  await tickets.click();
  await expect(tickets).toHaveAttribute('aria-pressed', 'false');
});

test('a link to a note not written yet offers to create it', async ({ page, board }) => {
  await board.open(page, 'brain?note=people/grace.md');
  await expect(page.getByText('There is no note at people/grace.md yet.')).toBeVisible();
  await page.getByRole('button', { name: 'Create the note' }).click();
  const code = page.getByRole('textbox', { name: 'Markdown of people/grace.md' });
  await expect(code).toHaveValue('# grace\n\n');
  await code.press('ControlOrMeta+End');
  await code.pressSequentially('Reviews the payments work.');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(toasts(page)).toContainText('Note created.');
  expect(readFileSync(join(board.dir, '.clara', 'people', 'grace.md'), 'utf8')).toContain(
    'Reviews the payments work.',
  );
});

test('the graph keeps settings of its own, and a note the board names shows the notes around it', async ({
  page,
  board,
}) => {
  await board.open(page, 'brain');
  const graph = page.getByRole('img', { name: /The second brain of Payments/ });
  await expect(graph).toBeVisible();
  const before = (await graph.getAttribute('aria-label')) ?? '';

  // The settings, as Obsidian's: leaving out done tickets takes their links out of the graph.
  const gear = page.getByRole('button', { name: 'Graph settings' });
  await gear.click();
  await expect(gear).toHaveAttribute('aria-expanded', 'true');
  const panel = page.getByRole('region', { name: 'Graph settings' });
  const reset = panel.getByRole('button', { name: 'Restore defaults' });
  await expect(reset).toBeDisabled();
  await panel.getByRole('checkbox', { name: 'Done tickets' }).uncheck();
  await expect(graph).not.toHaveAttribute('aria-label', before);
  await panel.getByRole('slider', { name: /Repel force/ }).fill('2000');
  expect(await seriousViolations(page), 'the graph settings').toEqual([]);

  // Kept in this browser, so they are there after a reload.
  await page.reload();
  await expect(graph).toBeVisible();
  await gear.click();
  await expect(panel.getByRole('checkbox', { name: 'Done tickets' })).not.toBeChecked();
  await reset.click();
  await expect(reset).toBeDisabled();
  await expect(graph).toHaveAttribute('aria-label', before);
  // The button that had focus is disabled now; Escape still closes, and focus goes to the gear.
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await expect(gear).toBeFocused();

  // An agent is a note before anyone writes it, linked to the tickets it holds.
  const tree = page.getByRole('navigation', { name: 'Notes' });
  await tree.getByRole('button', { name: /^agents/ }).click();
  await tree.getByRole('link', { name: 'codex' }).click();
  await expect(page).toHaveURL(/note=agents(%2F|\/)codex\.md$/);
  const note = page.getByRole('complementary', { name: /^Note: / });
  await expect(note.getByText(/The board names this/)).toBeVisible();
  // What an agent may run is edited by hand, so the page offers no page to write.
  await expect(note.getByRole('button', { name: 'Write a page' })).toHaveCount(0);
  await expect(note.getByText(/edited by hand in an editor/)).toBeVisible();

  // Its local graph, a link deep, then two.
  const local = note.getByRole('region', { name: 'Local graph' });
  const around = local.getByRole('img', { name: /within 1 link of this one/ });
  await expect(around).toBeVisible();
  await local.getByRole('slider').fill('2');
  await expect(local.getByRole('img', { name: /within 2 links of this one/ })).toBeVisible();

  // A person the board names gets a page written from here, and keeps its links.
  await tree.getByRole('button', { name: /^people/ }).click();
  await tree.getByRole('link', { name: 'bharat' }).click();
  await expect(page).toHaveURL(/note=people(%2F|\/)bharat\.md$/);
  await note.getByRole('button', { name: 'Write a page' }).click();
  const code = page.getByRole('textbox', { name: 'Markdown of people/bharat.md' });
  await expect(code).toHaveValue(/^# bharat\n\n$/);
  await code.press('ControlOrMeta+End');
  await code.pressSequentially('Owns the refunds work.');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(toasts(page)).toContainText('Note created.');
  expect(readFileSync(join(board.dir, '.clara', 'people', 'bharat.md'), 'utf8')).toContain(
    'Owns the refunds work.',
  );
});
