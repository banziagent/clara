/**
 * Finding a choice by typing, for the palette and the pickers: every word typed must appear in
 * the choice's label, keywords or group, and choices whose label starts with the first word
 * come first.
 */
import type { Choice } from '../state/ui.js';

/** Choices whose words hold every word typed, best first: label starts, then contains. */
export function filterChoices(choices: readonly Choice[], typed: string): Choice[] {
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...choices];
  const scored: { choice: Choice; score: number; index: number }[] = [];
  choices.forEach((choice, index) => {
    const label = choice.label.toLowerCase();
    const hay = `${label} ${(choice.keywords ?? '').toLowerCase()} ${(choice.group ?? '').toLowerCase()}`;
    if (!words.every((word) => hay.includes(word))) return;
    const first = words[0] as string;
    const score = label.startsWith(first)
      ? 0
      : (choice.keywords ?? '').toLowerCase().split(/\s+/).includes(first)
        ? 1
        : label.includes(first)
          ? 2
          : 3;
    scored.push({ choice, score, index });
  });
  return scored.sort((a, b) => a.score - b.score || a.index - b.index).map((s) => s.choice);
}
