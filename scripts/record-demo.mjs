// Records the tour for the README and the landing page (SPEC E3, "Recording"), saved as
// docs/media/demo.mp4 and docs/media/demo.gif. It has two acts:
//
//   1. `clara demo` in Chromium, while its scripted agents work the board. The stretches where
//      they work and nothing is clicked play fast, as a time-lapse.
//   2. A fresh clone of this repository, served with `clara serve`, as a board with a real
//      history: its Home, the second brain, insights, the replay of the
//      activity log and the command palette, in the dark theme.
//
//   npm run build && npm run demo:record
//
// It needs the build (it records the built `clara`, as a person would run it), Chromium in
// .playwright-browsers (`npm run e2e -- --install`) and ffmpeg on PATH. Everything it makes
// on the way, the demo's project, the clone, their CLARA_HOMEs and the raw video, lives in one
// temporary folder that is removed at the end; the repository is only read, by `git clone`.
// The page talks to the two servers on this machine and nothing else: any other request is
// refused. The demo says on every screen that it is a simulation, and the recording keeps
// that line in view while it is on screen.
import { spawn, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const media = join(root, 'docs', 'media');
const CLI = join(root, 'dist', 'cli.js');

/** The window the board is recorded in: the size the README's screenshots are read at. */
const SIZE = { width: 1440, height: 900 };
/** The GIF is narrower than the video, so it stays small enough for a README. */
const GIF_WIDTH = 800;
/**
 * GitHub and npmjs.com show a README's images through an image proxy that refuses anything
 * over 5 MB, and the image is then broken on both. This keeps clear of it.
 */
const GIF_LIMIT = 4 * 1024 * 1024;
/** The frame rates the GIF is tried at, best first, until it fits under GIF_LIMIT. */
const GIF_RATES = [8, 6, 5, 4];

process.env.PLAYWRIGHT_BROWSERS_PATH ??= join(root, '.playwright-browsers');

function stop(message) {
  console.error(message);
  process.exit(1);
}

for (const built of ['dist/cli.js', 'dist/web/index.html']) {
  if (!existsSync(join(root, built))) {
    stop(`${built} is missing. Run \`npm run build\` first: the recording uses the build.`);
  }
}

const probe = spawnSync('ffmpeg', ['-hide_banner', '-version'], { encoding: 'utf8' });
if (probe.error !== undefined) {
  stop(
    'ffmpeg is not on PATH, and the recording needs it to make the GIF and the MP4.\n' +
      'Install it (on macOS `brew install ffmpeg`, on Debian or Ubuntu `sudo apt install ffmpeg`) and run this again.',
  );
}
if (probe.status !== 0) {
  stop(`ffmpeg is on PATH but does not run:\n${probe.stderr.trim()}`);
}

const { chromium } = await import('@playwright/test');
if (!existsSync(chromium.executablePath())) {
  stop(
    `Chromium is not in ${relative(root, process.env.PLAYWRIGHT_BROWSERS_PATH) || '.'}.\n` +
      'Fetch it once with `npm run e2e -- --install` (about 150 MB, kept in the project).',
  );
}

/** Runs ffmpeg, quietly unless it fails. */
function ffmpeg(args) {
  const run = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], {
    encoding: 'utf8',
  });
  if (run.status !== 0) throw new Error(`ffmpeg ${args.join(' ')}\n${run.stderr}`);
}

/** Runs the built `clara` with `args` and waits for the link that --json prints first. */
function startClara(args, cwd, env) {
  const child = spawn(process.execPath, [CLI, ...args, '--port', '0', '--json'], {
    cwd,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  let err = '';
  child.stderr.on('data', (chunk) => {
    err += chunk.toString('utf8');
  });
  const ended = new Promise((done) => child.on('exit', (code) => done(code)));
  const link = new Promise((done, fail) => {
    child.stdout.on('data', (chunk) => {
      out += chunk.toString('utf8');
      try {
        done(JSON.parse(out).link);
      } catch {
        // Not all of it yet.
      }
    });
    void ended.then((code) => fail(new Error(`clara ${args[0]} stopped (${code}):\n${err}${out}`)));
  });
  return {
    link,
    /** Ctrl-C, as a person ends it: the demo removes its own project on the way out. */
    async stop() {
      if (child.exitCode === null) child.kill('SIGINT');
      return ended;
    },
  };
}

/** The environment the recorded `clara` runs in: its own home and git settings, never the person's. */
function cleanEnv(folder, name) {
  const bin = join(folder, `${name}-bin`);
  const tmp = join(folder, `${name}-tmp`);
  const home = join(folder, `${name}-home`);
  for (const each of [bin, tmp, home]) mkdirSync(each, { recursive: true });
  // `clara` may hand the system's browser a file that opens the board. Here Playwright's
  // Chromium opens it instead, so the system's opener is replaced by one that does nothing.
  for (const opener of ['open', 'xdg-open']) {
    writeFileSync(join(bin, opener), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  }
  writeFileSync(join(folder, 'gitconfig'), '');
  const { CLARA_ACTOR: _actor, ...env } = process.env;
  return {
    ...env,
    PATH: `${bin}${delimiter}${env.PATH ?? ''}`,
    TMPDIR: tmp,
    CLARA_HOME: home,
    NO_COLOR: '1',
    GIT_CONFIG_GLOBAL: join(folder, 'gitconfig'),
    GIT_CONFIG_NOSYSTEM: '1',
  };
}

/** `clara demo`: its project goes in this folder, and its home with it. */
function startDemo(folder) {
  return startClara(['demo'], folder, cleanEnv(folder, 'demo'));
}

/** `clara serve` on a shallow clone of this repository, the board as its last commit left it. */
function startOwnBoard(folder) {
  const clone = join(folder, 'clara');
  const cloned = spawnSync(
    'git',
    ['clone', '-q', '--depth', '1', pathToFileURL(root).href, clone],
    {
      encoding: 'utf8',
    },
  );
  if (cloned.status !== 0) throw new Error(`git clone failed:\n${cloned.stderr}`);
  return startClara(['serve'], clone, cleanEnv(folder, 'own'));
}

const pause = (ms) => new Promise((done) => setTimeout(done, ms));

/** Only the demo's own server, on this machine, may be asked for anything. */
function local(url) {
  try {
    const { protocol, hostname } = new URL(url);
    if (protocol === 'data:' || protocol === 'blob:') return true;
    return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '[::1]';
  } catch {
    return false;
  }
}

/** How much faster the stretches where the agents work and nothing is clicked are played. */
const LAPSE = 5;

/**
 * Keeps the parts of the recording worth showing. `keep()` starts a span played as it happened,
 * `lapse()` one played LAPSE times as fast, and `cut()` ends the span: what is between spans is
 * left out. The spans are in milliseconds from when the page opened.
 */
function editor(opened) {
  const at = () => Date.now() - opened;
  const spans = [];
  let open;
  const end = () => {
    if (open !== undefined) spans.push([open.from, at(), open.speed]);
    open = undefined;
  };
  return {
    spans,
    keep: () => {
      end();
      open = { from: at(), speed: 1 };
    },
    lapse: () => {
      end();
      open = { from: at(), speed: LAPSE };
    },
    cut: end,
  };
}

/** Goes to a view of the web app by its route, as the sidebar's links do. */
const go = (page, route) =>
  page.evaluate((hash) => {
    location.hash = hash;
  }, `#/${route}`);

/**
 * Act 1, about half a minute: `clara demo`'s board as the agents take tickets, one ticket
 * opened while its agent works, the agents' work as a time-lapse until it reaches review, the
 * review queue as the lead reads and approves it, the board as the work is merged, and the
 * project's Home and sprint as it lands.
 */
async function demoAct(page, link, edit) {
  const board = page.locator('.board-scroll');
  // Four columns fit the window: scrolled right, they are the ones work moves through.
  const toTheRight = () =>
    board.evaluate((element) =>
      element.scrollTo({ left: element.scrollWidth, behavior: 'smooth' }),
    );
  const card = (status) => page.locator(`[data-column="${status}"] [data-card-face]`).first();

  await page.goto(link);
  await page.locator('.connection-live').waitFor({ state: 'attached', timeout: 30_000 });
  await page.locator('.banner-simulation').waitFor({ timeout: 30_000 });
  await card('todo').waitFor({ timeout: 30_000 });
  edit.keep();

  // The board while the agents take their first tickets.
  const working = card('in_progress');
  await working.waitFor({ timeout: 60_000 });
  await pause(2_500);

  // One of those tickets, while its agent works on it.
  await working.click();
  await page.locator('#panel-title').waitFor({ timeout: 10_000 });
  await pause(1_800);
  await page
    .locator('.panel-section[aria-labelledby$="-activity"]')
    .evaluate((element) => element.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  await pause(2_500);
  await page.keyboard.press('Escape');
  await pause(400);
  await toTheRight();
  await pause(1_200);

  // The agents work on, fast, until the first work reaches review.
  edit.lapse();
  await card('in_review').waitFor({ timeout: 120_000 });
  edit.keep();
  await pause(1_500);

  // The review queue, while the lead reads the work and approves it.
  await page.locator('.nav a[href="#/review"]').click();
  await page.locator('.queue-link').first().waitFor({ timeout: 10_000 });
  await pause(500);
  await page.locator('.queue-link').first().click();
  // The lead approves once they have read it; a moment after, back to the board.
  await page.getByText(/is not waiting for review/).waitFor({ timeout: 30_000 });
  await pause(700);

  // The board again, as the approved work is merged and the next tickets start.
  await page.locator('.nav a[href="#/board"]').click();
  await card('todo').waitFor({ timeout: 10_000 });
  await toTheRight();
  await pause(2_500);
  edit.lapse();
  await pause(10_000);
  edit.keep();

  // The project's Home, and its sprint with the burndown.
  await go(page, 'home');
  await page.locator('#ph-week').waitFor({ timeout: 10_000 });
  await pause(2_000);
  await page.mouse.move(900, 500);
  await page.mouse.wheel(0, 700);
  await pause(1_800);
  await go(page, 'sprint');
  await page.getByRole('img', { name: /Burndown/ }).waitFor({ timeout: 10_000 });
  await pause(2_200);
  edit.cut();
}

/**
 * Act 2, about forty seconds: this repository's own board, switched to the dark theme. Its
 * Home, the second brain as it settles, zoomed, filtered and with a note open on its local
 * graph, insights, the activity log replayed, and the command palette.
 */
async function ownAct(page, link, edit) {
  await page.goto(link);
  await page.locator('.connection-live').waitFor({ state: 'attached', timeout: 30_000 });
  await go(page, 'home');
  await page.locator('#ph-epics').waitFor({ timeout: 15_000 });
  await pause(500);
  edit.keep();
  await pause(1_500);
  // The theme button goes from the system's to light, then to dark.
  const theme = page.locator('button', { hasText: /^Theme: / });
  await theme.click();
  await theme.click();
  await pause(1_500);
  await page.mouse.move(900, 500);
  await page.mouse.wheel(0, 600);
  await pause(1_500);

  // The second brain: the graph as it settles, then a step in, with a hub lit by the pointer.
  await go(page, 'brain');
  const canvas = page.locator('.brain canvas').first();
  await canvas.waitFor({ timeout: 15_000 });
  await pause(3_500);
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await pause(800);
  const box = await canvas.boundingBox();
  if (box !== null) {
    for (const [x, y] of [
      [0.35, 0.4],
      [0.45, 0.5],
      [0.55, 0.45],
      [0.62, 0.62],
    ]) {
      await page.mouse.move(box.x + box.width * x, box.y + box.height * y, { steps: 12 });
      await pause(600);
    }
  }
  // The graph's settings: filters, groups, display and forces.
  await page.getByRole('button', { name: 'Graph settings' }).first().click();
  await pause(2_200);
  await page.getByRole('button', { name: 'Graph settings' }).first().click();
  await pause(300);

  // A note open, with its fields, its text and the graph around it.
  await go(page, `brain?note=${encodeURIComponent('tickets/CLA-24.md')}`);
  await page.getByRole('complementary', { name: /^Note: / }).waitFor({ timeout: 10_000 });
  await pause(2_500);
  const depth = page.locator('.brain-local-depth input');
  if ((await depth.count()) > 0) {
    await depth.fill('2');
    await pause(2_200);
  }
  // Closing the note back to the whole graph. The recording's frames stall for a few seconds
  // on the first view after the note, so the stall falls here, on a picture already shown.
  await go(page, 'brain');
  await pause(3_500);

  // Insights, with the forecast from the board's own throughput.
  await go(page, 'insights');
  await page.locator('svg.chart-plot').first().waitFor({ timeout: 10_000 });
  await pause(2_200);
  await page.mouse.move(900, 500);
  await page.mouse.wheel(0, 700);
  await pause(1_500);

  // The activity log, replaying the board as it stood at each change.
  await go(page, 'activity');
  await page.locator('.activity-day').first().waitFor({ timeout: 10_000 });
  await pause(1_200);
  await page.getByRole('button', { name: 'Replay' }).click();
  await page.locator('.replay').waitFor({ timeout: 10_000 });
  await pause(600);
  await page.getByRole('button', { name: 'Play' }).click();
  await pause(4_500);

  // The command palette: any view, action or ticket, from the keyboard.
  await go(page, 'board');
  await pause(1_200);
  await page.keyboard.press('ControlOrMeta+k');
  await pause(500);
  await page.keyboard.type('brain', { delay: 110 });
  await pause(1_200);
  await page.keyboard.press('Enter');
  await pause(3_500);
  edit.cut();
}

/**
 * The raw recording as the MP4 and the GIF: each span kept trimmed out, sped up if it is a
 * time-lapse, and the spans joined.
 */
function convert(raw, spans, folder) {
  // Playwright records only the frames that change, so the film is made steady first, then
  // cut into its spans, then joined.
  const parts = spans.map(
    ([from, to, speed], index) =>
      `[s${index}]trim=start=${(from / 1000).toFixed(2)}:end=${(to / 1000).toFixed(2)},` +
      `setpts=(PTS-STARTPTS)/${speed}${speed > 1 ? ',fps=25' : ''}[p${index}]`,
  );
  const graph = [
    `[0:v]fps=25,split=${spans.length}${spans.map((_, index) => `[s${index}]`).join('')}`,
    ...parts,
    `${spans.map((_, index) => `[p${index}]`).join('')}concat=n=${spans.length}:v=1:a=0[v]`,
  ].join(';');
  const mp4 = join(media, 'demo.mp4');
  ffmpeg([
    '-i',
    raw,
    '-an',
    '-filter_complex',
    graph,
    '-map',
    '[v]',
    '-c:v',
    'libx264',
    '-preset',
    'slow',
    '-crf',
    '24',
    '-pix_fmt',
    'yuv420p',
    '-movflags',
    '+faststart',
    mp4,
  ]);

  const gif = join(media, 'demo.gif');
  const palette = join(folder, 'palette.png');
  for (const rate of GIF_RATES) {
    const scale = `fps=${rate},scale=${GIF_WIDTH}:-2:flags=lanczos`;
    // One palette for the whole film, from what changes, so the board's few colours stay
    // exact and the moving parts do not shimmer. No dither: a board is flat colour, and
    // dithering only adds bytes.
    ffmpeg(['-i', mp4, '-vf', `${scale},palettegen=max_colors=64:stats_mode=diff`, palette]);
    ffmpeg([
      '-i',
      mp4,
      '-i',
      palette,
      '-lavfi',
      `${scale}[x];[x][1:v]paletteuse=dither=none:diff_mode=rectangle`,
      '-loop',
      '0',
      gif,
    ]);
    if (statSync(gif).size <= GIF_LIMIT) break;
    if (rate === GIF_RATES.at(-1)) {
      throw new Error(
        `The GIF is ${mb(statSync(gif).size)}, over ${mb(GIF_LIMIT)} even at ${rate} frames a second.`,
      );
    }
  }
  return { mp4, gif };
}

const mb = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

const folder = mkdtempSync(join(tmpdir(), 'clara-record-'));
const demo = startDemo(folder);
const own = startOwnBoard(folder);
let browser;
try {
  const [demoLink, ownLink] = await Promise.all([demo.link, own.link]);
  // Chromium itself, not the headless shell, which draws no frames on macOS 26.
  browser = await chromium.launch({ channel: 'chromium' });
  const context = await browser.newContext({
    viewport: SIZE,
    colorScheme: 'light',
    reducedMotion: 'no-preference',
    recordVideo: { dir: join(folder, 'video'), size: SIZE },
  });
  await context.route('**/*', (route) =>
    local(route.request().url()) ? route.continue() : route.abort('blockedbyclient'),
  );
  const page = await context.newPage();
  const edit = editor(Date.now());
  console.log('Recording the tour: about two minutes, cut to about a minute and a quarter.');
  await demoAct(page, demoLink, edit);
  await ownAct(page, ownLink, edit);
  await context.close();
  const raw = join(folder, 'video', readdirSync(join(folder, 'video'))[0] ?? '');
  mkdirSync(media, { recursive: true });
  const { mp4, gif } = convert(raw, edit.spans, folder);
  const seconds = (
    edit.spans.reduce((sum, [from, to, speed]) => sum + (to - from) / speed, 0) / 1000
  ).toFixed(0);
  console.log(`${relative(root, mp4)}: ${mb(statSync(mp4).size)}, ${seconds} s`);
  console.log(`${relative(root, gif)}: ${mb(statSync(gif).size)}, ${GIF_WIDTH} px wide`);
} finally {
  await browser?.close();
  await Promise.all([demo.stop(), own.stop()]);
  rmSync(folder, { recursive: true, force: true });
}
