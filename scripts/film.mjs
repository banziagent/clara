// Cuts the trailer from the recorded tour (SPEC E3, "Recording"): about half a minute of the
// tour's best moments, cropped in close, each with a line that says what it shows, between
// title cards. It writes:
//
//   docs/media/film.mp4         the trailer, for the landing page
//   docs/media/film-poster.png  its first frame, shown before it plays
//   docs/media/demo.gif         the same trailer, smaller, for the README and npmjs.com
//
// The tour (docs/media/demo.mp4) and the times of its moments (docs/media/demo-shots.json) come
// from `npm run demo:record`, which runs this at its end. Run alone, it cuts again from them:
//
//   npm run demo:film
//
// The cards and the captions are HTML, drawn by Chromium with the network closed, and laid
// over the footage by ffmpeg. Nothing here is drawn over the product itself: every shot is the
// recording, cropped and scaled, and the demo's shots say they are a simulation.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const media = join(root, 'docs', 'media');

/** The trailer's frame: the tour's 16:10, at a size a landing page shows it. */
const W = 1280;
const H = 800;
const FPS = 25;
/** The tour's own frame, which the crops below are measured in. */
const TOUR = { width: 1440, height: 900 };

/** The README's GIF: narrower, and under the 5 MB that GitHub's and npm's image proxy shows. */
const GIF_WIDTH = 800;
const GIF_LIMIT = 4 * 1024 * 1024;
const GIF_RATES = [10, 8, 6, 5];

/** The agents' hues, as the board draws them (web/styles/tokens.css). */
const HUES = ['#2dd4bf', '#38bdf8', '#60a5fa', '#a78bfa', '#e879f9', '#f472b6'];

/**
 * The trailer, scene by scene. A card is a title drawn full frame. A shot is the tour from a
 * moment it recorded (`at`, a name from demo-shots.json, plus `from` seconds), for `dur` seconds
 * of trailer, played `speed` times as fast, cropped to `crop` ([x, y, width, height] in the
 * tour's pixels, 16:10), with `zoom` growing the crop's scale by that much over the shot. `demo`
 * marks the shots of `clara demo`, which carry the simulation tag (its words, when a string).
 */
const SCENES = [
  { card: 'open-1', dur: 1.5 },
  { card: 'open-2', dur: 1.5 },
  {
    at: 'board',
    from: 0.2,
    dur: 2.2,
    crop: [228, 48, 800, 500],
    caption: 'Your agents claim tickets on a live board',
    // No tag: this crop keeps the demo's own line, which says it is a simulation, whole.
  },
  {
    at: 'ticket',
    from: 0.2,
    dur: 2.6,
    crop: [560, 300, 880, 550],
    caption: 'Every step they take lands on the ticket',
    demo: true,
  },
  {
    at: 'lapse',
    from: 0,
    dur: 2,
    crop: [228, 48, 1212, 758],
    caption: 'Several at once, each in its own worktree',
    demo: 'clara demo: simulated agents, sped up 5 times',
  },
  {
    at: 'landed',
    from: 0.4,
    dur: 2.4,
    crop: [632, 48, 800, 500],
    caption: 'You review the work. Approve, and it lands',
    demo: true,
  },
  {
    at: 'sprint',
    from: 0,
    dur: 2.2,
    crop: [228, 48, 1056, 660],
    caption: 'Sprints and burndown keep themselves',
    demo: true,
  },
  { card: 'remembers', dur: 1.4 },
  {
    at: 'brain',
    from: 0.6,
    dur: 3.2,
    crop: [472, 108, 968, 605],
    zoom: 0.22,
    caption: 'A second brain: the whole project as one graph',
  },
  {
    at: 'note',
    from: 0.6,
    dur: 2.8,
    crop: [472, 108, 968, 605],
    caption: 'Each new chat starts with what the last one learned',
  },
  {
    at: 'insights',
    from: 0.2,
    dur: 2,
    crop: [228, 48, 1056, 660],
    caption: 'Insights from the work itself',
  },
  {
    at: 'palette',
    from: 0.2,
    dur: 2.4,
    crop: [228, 0, 1056, 660],
    caption: 'Every view and ticket, from the keyboard',
  },
  { card: 'end', dur: 3.6 },
];

const css = `
  * { box-sizing: border-box; margin: 0; }
  html, body { width: ${W}px; height: ${H}px; }
  body {
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI Variable Display",
      "Segoe UI", system-ui, Roboto, "Helvetica Neue", Arial, sans-serif;
    -webkit-font-smoothing: antialiased;
    color: #ededef;
  }
  .card {
    width: ${W}px; height: ${H}px; background: #0e0e10; position: relative; overflow: hidden;
    display: flex; flex-direction: column; justify-content: center; padding: 0 120px;
  }
  .card h1 {
    font-size: 104px; line-height: 1.02; font-weight: 700; letter-spacing: -0.045em;
    max-width: 15ch;
  }
  .lanes { position: absolute; inset: auto 0 0 0; height: 10px; display: flex; }
  .lanes i { flex: 1; }
  .agents { display: flex; gap: 14px; margin-top: 48px; }
  .agents i { width: 22px; height: 22px; border-radius: 50%; }
  .mark { display: flex; align-items: center; gap: 22px; margin-bottom: 40px; }
  .mark svg { width: 76px; height: 76px; }
  .mark b { font-size: 56px; font-weight: 700; letter-spacing: -0.03em; }
  .end h1 { font-size: 76px; max-width: 18ch; }
  .cmd {
    margin-top: 44px; align-self: flex-start; display: flex; align-items: center; gap: 18px;
    font: 500 40px/1 ui-monospace, "SF Mono", "Cascadia Mono", Menlo, Consolas, monospace;
    background: #ededef; color: #0e0e10; padding: 24px 32px; border-radius: 14px;
  }
  .cmd span { color: #8f8f98; }
  .small { margin-top: 30px; font-size: 26px; color: #b4b4bb; letter-spacing: -0.01em; }
  .caption {
    position: absolute; left: 40px; bottom: 40px; max-width: 1200px; white-space: nowrap;
    background: #0e0e10; color: #fff; border: 1px solid #3a3a40; border-radius: 14px;
    padding: 20px 28px 22px 26px; display: flex; gap: 18px; align-items: center;
    font-size: 46px; line-height: 1.15; font-weight: 650; letter-spacing: -0.025em;
    box-shadow: 0 24px 60px -20px rgb(0 0 0 / 0.55);
  }
  .caption i { flex: none; width: 14px; height: 14px; border-radius: 50%; }
  .tag {
    position: absolute; right: 24px; top: 20px; font-size: 19px; font-weight: 600;
    color: #fff; background: rgb(14 14 16 / 0.86); border-radius: 999px; padding: 9px 16px;
  }
`;

const logo =
  '<svg viewBox="0 0 96 96" aria-hidden="true"><rect x="1" y="1" width="94" height="94" rx="22" fill="#18181b" stroke="#3f3f46" stroke-width="2"/>' +
  '<rect x="20" y="22" width="16" height="52" rx="5" fill="#ededef"/><rect x="40" y="22" width="16" height="36" rx="5" fill="#ededef" fill-opacity="0.72"/>' +
  '<rect x="60" y="22" width="16" height="20" rx="5" fill="#ededef" fill-opacity="0.44"/></svg>';
const lanes = `<div class="lanes">${HUES.map((hue) => `<i style="background:${hue}"></i>`).join('')}</div>`;
const agents = (count) =>
  `<div class="agents">${HUES.slice(0, count)
    .map((hue) => `<i style="background:${hue}"></i>`)
    .join('')}</div>`;

/** The title cards, as HTML. */
const CARDS = {
  'open-1': `<div class="card"><h1>Your coding agents write the code.</h1>${agents(6)}${lanes}</div>`,
  'open-2': `<div class="card"><h1>Clara runs the project.</h1>${lanes}</div>`,
  remembers: `<div class="card"><h1>And it remembers everything.</h1>${lanes}</div>`,
  end: `<div class="card end"><div class="mark">${logo}<b>Clara</b></div>
    <h1>Project management for teams that work with coding agents.</h1>
    <div class="cmd"><span>$</span>npx clara-ipm demo</div>
    <p class="small">Claude Code, Codex, Gemini CLI and more. Free and open source.</p>${lanes}</div>`,
};

/** Runs ffmpeg, quietly unless it fails. */
function ffmpeg(args) {
  const run = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], {
    encoding: 'utf8',
  });
  if (run.status !== 0) throw new Error(`ffmpeg ${args.join(' ')}\n${run.stderr}`);
}

const encode = ['-c:v', 'libx264', '-preset', 'medium', '-crf', '16', '-pix_fmt', 'yuv420p'];

/** Draws each card and caption as a picture, in Chromium, with every request refused. */
async function draw(folder) {
  process.env.PLAYWRIGHT_BROWSERS_PATH ??= join(root, '.playwright-browsers');
  const { chromium } = await import('@playwright/test');
  const browser = await chromium.launch({ channel: 'chromium' });
  try {
    const page = await browser.newPage({ viewport: { width: W, height: H } });
    await page.route('**/*', (route) => route.abort('blockedbyclient'));
    const shoot = async (html, file, clear) => {
      await page.setContent(`<!doctype html><style>${css}</style><body>${html}</body>`);
      await page.screenshot({ path: file, omitBackground: clear });
    };
    for (const [name, html] of Object.entries(CARDS)) {
      await shoot(html, join(folder, `card-${name}.png`), false);
    }
    for (const [index, scene] of SCENES.entries()) {
      if (scene.caption === undefined) continue;
      const hue = HUES[index % HUES.length];
      const said = typeof scene.demo === 'string' ? scene.demo : 'clara demo: simulated agents';
      const tag = scene.demo ? `<span class="tag">${said}</span>` : '';
      await shoot(
        `<div class="caption"><i style="background:${hue}"></i>${scene.caption}</div>${tag}`,
        join(folder, `caption-${index}.png`),
        true,
      );
    }
  } finally {
    await browser.close();
  }
}

/** One scene as its own short video, so the scenes can be joined without a seam. */
function scene(tour, shots, folder, scene, index) {
  const file = join(folder, `scene-${String(index).padStart(2, '0')}.mp4`);
  const dur = scene.dur.toFixed(2);
  if (scene.card !== undefined) {
    // A card holds still: the cut to it is the movement, and a still frame costs the GIF nothing.
    ffmpeg([
      ...['-loop', '1', '-framerate', String(FPS), '-t', dur, '-i'],
      join(folder, `card-${scene.card}.png`),
      ...['-vf', `fps=${FPS}`, '-t', dur, ...encode, file],
    ]);
    return file;
  }
  const moment = shots[scene.at];
  if (moment === undefined) throw new Error(`demo-shots.json has no moment called ${scene.at}.`);
  const speed = scene.speed ?? 1;
  const start = Math.max(0, moment + (scene.from ?? 0));
  const [x, y, w, h] = scene.crop;
  if (x + w > TOUR.width || y + h > TOUR.height) {
    throw new Error(`The crop of ${scene.at} runs off the tour's frame.`);
  }
  const zoom = scene.zoom ?? 0;
  // A zoom grows the picture each frame, then cuts the frame from its middle again.
  const grow =
    zoom > 0
      ? `,scale=w='2*trunc(${W / 2}*(1+${zoom}*t/${dur}))':h='2*trunc(${H / 2}*(1+${zoom}*t/${dur}))':eval=frame:flags=lanczos,crop=${W}:${H}`
      : '';
  // The caption rises into place a moment after the cut.
  ffmpeg([
    ...['-ss', start.toFixed(2), '-t', (scene.dur * speed + 0.5).toFixed(2), '-i', tour],
    ...['-loop', '1', '-framerate', String(FPS), '-i', join(folder, `caption-${index}.png`)],
    '-filter_complex',
    `[0:v]setpts=(PTS-STARTPTS)/${speed},fps=${FPS},crop=${w}:${h}:${x}:${y},scale=${W}:${H}:flags=lanczos${grow}[v];` +
      `[1:v]format=rgba,fade=t=in:st=0.12:d=0.22:alpha=1[c];` +
      `[v][c]overlay=x=0:y='if(lt(t,0.12),26,max(0,26-(t-0.12)*120))':shortest=1[out]`,
    ...['-map', '[out]', '-t', dur, ...encode, file],
  ]);
  return file;
}

/** The trailer from the tour and its moments: the MP4, its poster and the GIF. */
export async function makeFilm({
  tour = join(media, 'demo.mp4'),
  shots = JSON.parse(readFileSync(join(media, 'demo-shots.json'), 'utf8')),
} = {}) {
  const folder = mkdtempSync(join(tmpdir(), 'clara-film-'));
  try {
    await draw(folder);
    const files = SCENES.map((each, index) => scene(tour, shots, folder, each, index));
    const list = join(folder, 'scenes.txt');
    writeFileSync(list, files.map((file) => `file '${file}'`).join('\n'));
    mkdirSync(media, { recursive: true });
    const mp4 = join(media, 'film.mp4');
    ffmpeg([
      ...['-f', 'concat', '-safe', '0', '-i', list],
      ...['-c:v', 'libx264', '-preset', 'slow', '-crf', '22', '-pix_fmt', 'yuv420p'],
      ...['-movflags', '+faststart', mp4],
    ]);
    const poster = join(media, 'film-poster.png');
    ffmpeg(['-i', mp4, '-frames:v', '1', poster]);

    const gif = join(media, 'demo.gif');
    const palette = join(folder, 'palette.png');
    for (const rate of GIF_RATES) {
      const scale = `fps=${rate},scale=${GIF_WIDTH}:-2:flags=lanczos`;
      // One palette for the whole trailer, from what changes; no dither, since a board is flat
      // colour and dithering only adds bytes.
      ffmpeg(['-i', mp4, '-vf', `${scale},palettegen=max_colors=96:stats_mode=diff`, palette]);
      ffmpeg([
        ...['-i', mp4, '-i', palette],
        ...['-lavfi', `${scale}[x];[x][1:v]paletteuse=dither=none:diff_mode=rectangle`],
        ...['-loop', '0', gif],
      ]);
      if (statSync(gif).size <= GIF_LIMIT) break;
      if (rate === GIF_RATES.at(-1)) {
        throw new Error(
          `The GIF is ${mb(statSync(gif).size)}, over ${mb(GIF_LIMIT)} even at ${rate} fps.`,
        );
      }
    }
    const seconds = SCENES.reduce((sum, each) => sum + each.dur, 0).toFixed(0);
    console.log(`${relative(root, mp4)}: ${mb(statSync(mp4).size)}, ${seconds} s`);
    console.log(`${relative(root, gif)}: ${mb(statSync(gif).size)}, ${GIF_WIDTH} px wide`);
    return { mp4, poster, gif };
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

const mb = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await makeFilm();
}
