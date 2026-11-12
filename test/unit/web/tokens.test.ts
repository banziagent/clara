/**
 * `web/styles/tokens.css` against docs/DESIGN.md: the same colours in both themes, and every
 * pair of text and surface at least as far apart as the design says (WCAG 2 contrast).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(import.meta.dirname, '../../..');
const css = readFileSync(join(root, 'web/styles/tokens.css'), 'utf8');
const design = readFileSync(join(root, 'docs/DESIGN.md'), 'utf8');

type Theme = Record<string, string>;

function block(after: string): Theme {
  const start = css.indexOf(after);
  if (start === -1) throw new Error(`tokens.css has no ${after}`);
  const open = css.indexOf('{', start + after.length - 1);
  const close = css.indexOf('}', open);
  const theme: Theme = {};
  for (const match of css
    .slice(open + 1, close)
    .matchAll(/(--clara-[\w-]+):\s*(#[0-9a-f]{6});/gi)) {
    theme[match[1] as string] = (match[2] as string).toLowerCase();
  }
  return theme;
}

const light = block(':root {');
const systemDark = block(':root:not([data-theme="light"]) {');
const chosenDark = block(':root[data-theme="dark"] {');

/** The colour tables of DESIGN.md: token, light, dark. */
const tables = [
  ...design.matchAll(/^\| `(--clara-[\w-]+)`[^|]*\| `(#[0-9A-F]{6})` \| `(#[0-9A-F]{6})` \|/gim),
].map((match) => ({
  token: match[1] as string,
  light: (match[2] as string).toLowerCase(),
  dark: (match[3] as string).toLowerCase(),
}));

function channels(hex: string): [number, number, number] {
  const value = Number.parseInt(hex.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

function luminance([r, g, b]: [number, number, number]): number {
  const linear = (c: number) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

function contrast(a: [number, number, number], b: [number, number, number]): number {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (high + 0.05) / (low + 0.05);
}

/** `color-mix(in srgb, hue 12%, surface)`, as the app draws an agent's tint. */
function tint(hue: string, surface: string): [number, number, number] {
  const h = channels(hue);
  const s = channels(surface);
  return [0, 1, 2].map((i) => Math.round((h[i] as number) * 0.12 + (s[i] as number) * 0.88)) as [
    number,
    number,
    number,
  ];
}

const SURFACES = ['--clara-canvas', '--clara-surface', '--clara-sunken'];
const AGENTS = [1, 2, 3, 4, 5, 6].map((n) => `--clara-agent-${n}`);

/** [text, background, at least]. */
function rules(): [string, string, number][] {
  const pairs: [string, string, number][] = [];
  for (const surface of SURFACES) {
    pairs.push(['--clara-text', surface, 7]);
    pairs.push(['--clara-text-2', surface, 4.5]);
    pairs.push(['--clara-text-3', surface, 4.5]);
    pairs.push(['--clara-control', surface, 3]);
    pairs.push(['--clara-focus', surface, 3]);
    pairs.push(['--clara-warm', surface, 4.5]);
    pairs.push(['--clara-danger', surface, 4.5]);
    pairs.push(['--clara-success', surface, 4.5]);
    pairs.push(['--clara-chart', surface, 3]);
    for (const agent of AGENTS) pairs.push([agent, surface, 4.5]);
  }
  pairs.push(['--clara-on-ink', '--clara-ink', 7]);
  pairs.push(['--clara-warm', '--clara-warm-tint', 4.5]);
  pairs.push(['--clara-text', '--clara-warm-tint', 7]);
  pairs.push(['--clara-danger', '--clara-danger-tint', 4.5]);
  pairs.push(['--clara-text', '--clara-danger-tint', 7]);
  pairs.push(['--clara-success', '--clara-success-tint', 4.5]);
  pairs.push(['--clara-text', '--clara-success-tint', 7]);
  return pairs;
}

describe('the design tokens', () => {
  it('are the colours DESIGN.md lists, in both themes', () => {
    expect(tables.length).toBeGreaterThanOrEqual(24);
    for (const { token, light: day, dark: night } of tables) {
      expect(light[token], token).toBe(day);
      expect(systemDark[token], token).toBe(night);
    }
  });

  it('give the dark theme the same values whether the system or a person chose it', () => {
    expect(chosenDark).toEqual(systemDark);
    expect(Object.keys(systemDark).sort()).toEqual(Object.keys(light).sort());
  });

  for (const [name, theme] of [
    ['light', light],
    ['dark', systemDark],
  ] as const) {
    it(`keep every pair of text and surface apart in the ${name} theme`, () => {
      const failures: string[] = [];
      for (const [text, background, least] of rules()) {
        const ratio = contrast(
          channels(theme[text] as string),
          channels(theme[background] as string),
        );
        if (ratio < least)
          failures.push(`${text} on ${background}: ${ratio.toFixed(2)} < ${least}`);
      }
      for (const agent of AGENTS) {
        const ratio = contrast(
          channels(theme[agent] as string),
          tint(theme[agent] as string, theme['--clara-surface'] as string),
        );
        if (ratio < 4.5) failures.push(`${agent} on its tint: ${ratio.toFixed(2)} < 4.5`);
      }
      expect(failures).toEqual([]);
    });
  }

  it('steps the cumulative flow from the work to do to the work done, apart at each step', () => {
    const FLOW = ['todo', 'progress', 'review', 'done'].map((band) => `--clara-flow-${band}`);
    for (const [theme, darker] of [
      [light, true],
      [systemDark, false],
    ] as const) {
      const steps = FLOW.map((token) => luminance(channels(theme[token] as string)));
      steps.slice(1).forEach((step, index) => {
        const before = steps[index] as number;
        // Darker toward done on the light canvas, lighter toward done on the dark one.
        expect(darker ? step < before : step > before, FLOW[index + 1]).toBe(true);
        const apart = contrast(
          channels(theme[FLOW[index] as string] as string),
          channels(theme[FLOW[index + 1] as string] as string),
        );
        expect(apart, `${FLOW[index]} to ${FLOW[index + 1]}`).toBeGreaterThanOrEqual(1.4);
      });
      // The work done is the band read most, so it stands out from the page.
      const done = contrast(
        channels(theme['--clara-flow-done'] as string),
        channels(theme['--clara-canvas'] as string),
      );
      expect(done).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('measures contrast as WCAG does', () => {
    expect(contrast(channels('#000000'), channels('#ffffff'))).toBeCloseTo(21, 5);
    expect(contrast(channels('#777777'), channels('#ffffff'))).toBeCloseTo(4.48, 2);
  });
});
