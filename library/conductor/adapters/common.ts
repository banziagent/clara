/**
 * What the adapters for agents other than Claude Code share (D8, D-112): reading a line of
 * JSON, the one text an agent with no separate place for instructions is given, the lock on
 * an open run, and the probe for a version.
 */
import { join } from 'node:path';
import type { AgentRequest, Detection, RunEvent } from '../adapter.js';
import type { Probe } from '../probe.js';

export type Json = Record<string, unknown>;

export const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A count an agent reported, or 0 for anything that is not one. */
export const count = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0;

/** A string that says something, or undefined. */
export const words = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value : undefined;

/** A line of JSON as an object, or undefined for a line that is not one. */
export function jsonLine(line: string): Json | undefined {
  const trimmed = line.trim();
  if (!trimmed.startsWith('{')) return undefined;
  try {
    const value: unknown = JSON.parse(trimmed);
    return isObject(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

/**
 * A second lock behind the conductor's: nothing builds a run that skips every prompt unless a
 * person on this machine said yes to it for this repository.
 */
export function requireConsent(request: AgentRequest): void {
  if (request.permissions === 'open' && request.openConsent !== true) {
    throw new Error('An open run needs this machine’s consent for the repository.');
  }
}

/**
 * The run's rules, then the message: one text, for an agent with no place for instructions of
 * its own apart from the files of the repository it works in.
 */
export function wholePrompt(request: AgentRequest): string {
  return `${request.instructions}\n\n---\n\n${request.prompt}`;
}

/** Where the whole prompt is written for an agent that is pointed at it. */
export const promptPath = (request: AgentRequest): string => join(request.scratch, 'prompt.md');

/**
 * The words that point an agent at its prompt in a file, for an agent whose only documented
 * way to take a prompt is an argument. A file keeps a long ticket off the command line, where
 * every system has a limit and anyone on the machine can read it.
 */
export function pointer(request: AgentRequest): string {
  return `Your instructions and your work for this run are in the file ${promptPath(request)}. Read all of it before you do anything else, then do what it says.`;
}

/** The version a CLI prints, such as `0.48.1` in `codex-cli 0.48.1`. */
export function versionIn(text: string): string | undefined {
  return /\d+\.\d+\.\d+[\w.+-]*/.exec(text)?.[0];
}

/**
 * Whether the CLI is here, by `<command> --version`. Whether it is signed in is left unknown:
 * none of these CLIs documents a way to ask without a network call.
 */
export async function detectVersion(
  probe: Probe,
  command: string,
  prefix: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
): Promise<Detection> {
  const found = await probe(command, [...prefix, '--version'], env);
  if (found === undefined || found.code !== 0) return { installed: false };
  const version = versionIn(found.stdout);
  return { installed: true, ...(version !== undefined && { version }) };
}

/**
 * Collects the pieces of a message an agent streams, so the log shows it once, whole, rather
 * than a line per fragment. `flush` gives what was collected as one text event.
 */
export function textBuffer(): { add(text: string): void; flush(): RunEvent[] } {
  let collected = '';
  return {
    add(text) {
      collected += text;
    },
    flush() {
      const text = collected.trim();
      collected = '';
      return text === '' ? [] : [{ type: 'text', text }];
    },
  };
}

/** The end of a failed call's errors, for its result. */
export function failure(agent: string, exitCode: number | null, stderr: string): string {
  const errors = stderr.trim().slice(-600);
  return `${agent} stopped with exit code ${exitCode ?? 'none'}.${errors === '' ? '' : ` ${errors}`}`;
}

/**
 * What an adapter keeps: the agent's id, its options for tests, and its probe. Each adapter
 * takes these so a test can point it at the fake agent and a probe of its own.
 */
export interface AdapterOptions {
  /** The command to run. Each adapter has its default. */
  command?: string;
  /** Arguments put before the adapter's own, such as a script for `node`. */
  args?: readonly string[];
  probe?: Probe;
}
