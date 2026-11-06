/**
 * The agents Clara can start, one adapter each. A profile names its adapter by id
 * (`.clara/agents/<name>.md`), and an agent named after one needs no profile.
 *
 * Claude Code is first class: tested most, against a fake of its CLI, and the one Demo 1 and the
 * docs lead with. Each adapter is labelled experimental wherever it is shown until it has run
 * against its real CLI (B5, D-112); the others are written from each agent's documentation.
 */
import type { AgentAdapter } from '../adapter.js';
import { antigravityAdapter } from './antigravity.js';
import { claudeAdapter } from './claude.js';
import { codexAdapter } from './codex.js';
import { copilotAdapter } from './copilot.js';
import { cursorAdapter } from './cursor.js';
import { customAdapter } from './custom.js';
import { geminiAdapter } from './gemini.js';
import { opencodeAdapter } from './opencode.js';

export function builtInAdapters(): AgentAdapter[] {
  return [
    claudeAdapter(),
    codexAdapter(),
    geminiAdapter(),
    antigravityAdapter(),
    cursorAdapter(),
    opencodeAdapter(),
    copilotAdapter(),
    customAdapter(),
  ];
}
