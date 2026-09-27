/** What a new board starts with. */
import { FORMAT_VERSION } from '../version.js';
import type { AgentProfile, Config } from './types.js';

/**
 * A complete config for a new board. Every setting is present so that a person reading
 * `config.json` can see what there is to change.
 */
export function defaultConfig(key: string, name: string, people: readonly string[] = []): Config {
  return {
    version: FORMAT_VERSION,
    key,
    name,
    people: [...people],
    review: { mode: 'human', reviewer: null },
    checks: [],
    conductor: {
      max_parallel: 3,
      max_minutes: 45,
      max_attempts: 2,
      daily_budget_usd: 20,
      base_branch: 'main',
      setup: [],
      on_approve: 'pr',
    },
    routing: [],
    wip_limits: {},
    stale_after_minutes: 120,
    git: { auto_commit: false },
    notify: [],
    automations: { epic_auto_done: true, flag_stale: true, sprint_digest: true },
    routines: [],
  };
}

/** A profile for an agent that has none yet: its adapter's defaults and no extra instructions. */
export function defaultAgent(name: string, adapter: string): AgentProfile {
  return {
    name,
    adapter,
    model: null,
    runtime: 'local',
    max_parallel: 1,
    permissions: 'guarded',
    body: '',
  };
}
