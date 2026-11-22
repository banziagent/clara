// Records Demo 1 for the README and the landing page (SPEC E3, "Recording"): `clara demo` in
// Chromium, while its scripted agents work the board, saved as docs/media/demo.mp4 and
// docs/media/demo.gif.
//
//   npm run build && npm run demo:record
//
// It needs the build (it records the built `clara`, as a person would run it), Chromium in
// .playwright-browsers (`npm run e2e -- --install`) and ffmpeg on PATH. Everything it makes
// on the way, the demo's project, its CLARA_HOME and the raw video, lives in one temporary
// folder that is removed at the end. The page talks to the demo's own server on this machine
// and nothing else: any other request is refused. The demo says on every screen that it is a
// simulation, and the recording keeps that line in view.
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
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const media = join(root, 'docs', 'media');
const CLI = join(root, 'dist', 'cli.js');

/** The window the board is recorded in: the size the README's screenshots are read at. */
const SIZE = { width: 1440, height: 900 };
/** The GIF is narrower than the video, so it stays small enough for a README. */
const GIF_WIDTH = 960;
/** GitHub shows a README's images up to 10 MB; this keeps well clear of it. */
const GIF_LIMIT = 6 * 1024 * 1024;
/** The frame rates the GIF is tried at, best first, until it fits under GIF_LIMIT. */
const GIF_RATES = [12, 10, 8];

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

/** Waits for the demo to print its board's link, which --json prints as the first thing. */
function startDemo(folder) {
  const bin = join(folder, 'bin');
  const tmp = join(folder, 'tmp');
  const home = join(folder, 'home');
  for (const each of [bin, tmp, home]) mkdirSync(each, { recursive: true });
  // The demo hands the system's browser a file that opens the board. Here Playwright's
  // Chromium opens it instead, so the system's opener is replaced by one that does nothing.
  for (const name of ['open', 'xdg-open']) {
    writeFileSync(join(bin, name), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  }
  writeFileSync(join(folder, 'gitconfig'), '');
  const { CLARA_ACTOR: _actor, ...env } = process.env;
  const child = spawn(process.execPath, [CLI, 'demo', '--port', '0', '--json'], {
    cwd: folder,
    env: {
      ...env,
      PATH: `${bin}${delimiter}${env.PATH ?? ''}`,
      // The demo's project goes in this folder, and its home with it, never the person's.
      TMPDIR: tmp,
      CLARA_HOME: home,
      NO_COLOR: '1',
      GIT_CONFIG_GLOBAL: join(folder, 'gitconfig'),
      GIT_CONFIG_NOSYSTEM: '1',
    },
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
    void ended.then((code) => fail(new Error(`clara demo stopped (${code}):\n${err}${out}`)));
  });
  return {
    link,
    /** Ctrl-C, as a person ends the demo: it removes its own project on the way out. */
    async stop() {
      if (child.exitCode === null) child.kill('SIGINT');
      return ended;
    },
  };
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

/**
 * What the viewer sees, about half a minute of it: the board as agents take tickets, one
 * ticket opened while its agent works, the board as work reaches review, the review queue as
 * the lead reads and approves it, and the board again as the work is merged. The demo runs at
 * a pace a person can follow, so there are stretches where an agent is still working and
 * nothing moves; `watch` returns the spans worth keeping, in milliseconds from when the page
 * opened, and the rest is cut.
 */
async function watch(page, link, opened) {
  const at = () => Date.now() - opened;
  const spans = [];
  let from = 0;
  const keep = () => {
    from = at();
  };
  const cut = () => spans.push([from, at()]);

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
  keep();

  // The board while the agents take their first tickets.
  const working = card('in_progress');
  await working.waitFor({ timeout: 60_000 });
  await pause(4_000);

  // One of those tickets, while its agent works on it.
  await working.click();
  await page.locator('#panel-title').waitFor({ timeout: 10_000 });
  await pause(2_500);
  await page
    .locator('.panel-section[aria-labelledby$="-activity"]')
    .evaluate((element) => element.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  await pause(4_000);
  await page.keyboard.press('Escape');
  await pause(500);
  await toTheRight();
  await pause(3_500);
  cut();

  // The agents work on; the film takes up again just before the first work reaches review.
  await card('in_review').waitFor({ timeout: 120_000 });
  spans.push([Math.max(from, at() - 2_000), at()]);
  keep();
  await pause(2_500);

  // The review queue, while the lead reads the work and approves it.
  await page.locator('.nav a[href="#/review"]').click();
  await page.locator('.queue-link').first().waitFor({ timeout: 10_000 });
  await pause(700);
  await page.locator('.queue-link').first().click();
  await pause(6_000);

  // The board again, as the approved work is merged and the next tickets start.
  await page.locator('.nav a[href="#/board"]').click();
  await card('todo').waitFor({ timeout: 10_000 });
  await toTheRight();
  await pause(8_000);
  cut();
  return spans;
}

/** The raw recording as the MP4 and the GIF, cut to the spans `watch` kept. */
function convert(raw, spans, folder) {
  const kept = spans
    .map(([from, to]) => `between(t,${(from / 1000).toFixed(2)},${(to / 1000).toFixed(2)})`)
    .join('+');
  // Playwright records only the frames that change, so the film is made steady first, then
  // cut, then its timestamps closed up over the cuts.
  const cutting = `fps=25,select='${kept}',setpts=N/25/TB`;
  const mp4 = join(media, 'demo.mp4');
  ffmpeg([
    '-i',
    raw,
    '-an',
    '-vf',
    cutting,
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
    // exact and the moving parts do not shimmer.
    ffmpeg(['-i', mp4, '-vf', `${scale},palettegen=max_colors=128:stats_mode=diff`, palette]);
    ffmpeg([
      '-i',
      mp4,
      '-i',
      palette,
      '-lavfi',
      `${scale}[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle`,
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
let browser;
try {
  const link = await demo.link;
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
  const opened = Date.now();
  console.log('Recording the demo: about a minute, cut to about half that.');
  const spans = await watch(page, link, opened);
  await context.close();
  const raw = join(folder, 'video', readdirSync(join(folder, 'video'))[0] ?? '');
  mkdirSync(media, { recursive: true });
  const { mp4, gif } = convert(raw, spans, folder);
  const seconds = (spans.reduce((sum, [from, to]) => sum + to - from, 0) / 1000).toFixed(0);
  console.log(`${relative(root, mp4)}: ${mb(statSync(mp4).size)}, ${seconds} s`);
  console.log(`${relative(root, gif)}: ${mb(statSync(gif).size)}, ${GIF_WIDTH} px wide`);
} finally {
  await browser?.close();
  await demo.stop();
  rmSync(folder, { recursive: true, force: true });
}
