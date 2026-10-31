/**
 * The agents Clara can start, one adapter each. A profile names its adapter by id
 * (`.clara/agents/<name>.md`), and an agent named after one needs no profile.
 */
import type { AgentAdapter } from '../adapter.js';
import { claudeAdapter } from './claude.js';

export function builtInAdapters(): AgentAdapter[] {
  return [claudeAdapter()];
}
