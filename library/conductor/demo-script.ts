/**
 * The script behind Demo 1 (`clara demo`, D-111): a made-up project's board, and what each of
 * its scripted agents does on each ticket. It ships in `templates/demo/demo.json`, beside the
 * project (`project/`) and the files each ticket's agent writes (`work/<ticket>/`).
 *
 * A ticket's script is a list of calls. The agent's first call on the ticket plays the first,
 * and each resume of its session plays the next: after an answer to its question, or after
 * the checks failed. Each call is a list of steps, every one of them real: a read reads the
 * file, a write copies the prepared file into the worktree, a commit commits, and a checkpoint
 * or a block goes to the board through Clara's MCP server, as a real agent's would.
 */
import { z } from 'zod';
import { PRIORITIES, TICKET_TYPES } from '../model/types.js';

/** The script's file, in the template's folder. */
export const DEMO_SCRIPT = 'demo.json';
/** The project the demo's repository starts as, in the template's folder. */
export const DEMO_PROJECT = 'project';
/** What each ticket's agent writes, in `work/<ticket>/`, in the template's folder. */
export const DEMO_WORK = 'work';

/** A path inside the project, with `/` and no `..`: what a step may read or write. */
const projectPath = z
  .string()
  .regex(
    /^(?!\/)(?!.*(?:^|\/)\.\.?(?:\/|$))[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/,
    'must be a path inside the project, such as src/format.js',
  );

/** A folder of `work/`: a ticket's id, or one with a suffix, such as `LED-5.first`. */
const workFolder = z.string().regex(/^[A-Z][A-Z0-9]*-\d+(?:\.[a-z]+)?$/, 'must be a ticket id');

const text = z.string().trim().min(1, 'must not be empty');

export const demoStepSchema = z.union([
  /** Something the agent says as it works. */
  z.strictObject({ say: text }),
  /** Reads a file of the worktree, which must be there. */
  z.strictObject({ read: projectPath }),
  /** Writes the file prepared in `work/<from>/`, `from` being the ticket's own id by default. */
  z.strictObject({ write: projectPath, from: workFolder.optional() }),
  /** Commits what the call wrote since its last commit. */
  z.strictObject({ commit: text }),
  /** `clara_checkpoint`: ticks criteria by number, and can rewrite the handoff. */
  z.strictObject({
    checkpoint: z.strictObject({
      done: z.array(z.number().int().min(1)).default([]),
      handoff: text.optional(),
    }),
  }),
  /** `clara_block`: one question for a person, after which the call ends. */
  z.strictObject({ block: z.strictObject({ reason: text, question: text }) }),
]);

export type DemoStep = z.infer<typeof demoStepSchema>;

const callSchema = z.strictObject({
  steps: z.array(demoStepSchema).min(1),
  /** The agent's last word on the call: its summary, or why it stopped. */
  summary: text,
});

const ticketScriptSchema = z.strictObject({
  calls: z.array(callSchema).min(1),
  /** The reviewer's opinion, which Clara adds to the ticket as its comment. */
  review: text,
  /** What the lead answers when the agent asks its question. */
  answer: text.optional(),
});

export type DemoTicketScript = z.infer<typeof ticketScriptSchema>;

/** A ticket as the demo creates it. Its fields are checked again by `ticket.create`. */
const ticketSchema = z.strictObject({
  id: workFolder,
  title: text,
  type: z.enum(TICKET_TYPES),
  priority: z.enum(PRIORITIES),
  labels: z.array(z.string()).default([]),
  /** `done` is created in todo and moved, as work finished before the board. */
  status: z.enum(['backlog', 'todo', 'done']).default('todo'),
  assignee: z.string().optional(),
  depends_on: z.array(workFolder).default([]),
  description: text,
  criteria: z.array(text).default([]),
  script: ticketScriptSchema.optional(),
});

export type DemoTicket = z.infer<typeof ticketSchema>;

export const demoScriptSchema = z
  .strictObject({
    about: z.string(),
    board: z.strictObject({
      key: z.string(),
      name: text,
      /** The person who leads the project: they answer, approve and land. */
      lead: z.string(),
      /** Who commits as the lead, in the demo's repository only. */
      git: z.strictObject({ name: text, email: text }),
      /** The commit of the project before the board. */
      first_commit: text,
      /** The commit of the board once it is planned. */
      board_commit: text,
      checks: z.array(z.strictObject({ name: text, run: text })),
      /** Settings by dotted name, as `clara config` takes them. */
      settings: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
      /**
       * The sprint the board is planned into, started on the day the demo runs: every open
       * ticket but the backlog's is in it, so the sprint and graph views show the work.
       */
      sprint: z.strictObject({
        name: text,
        goal: text,
        /** How many days it runs, the first being today. */
        days: z.number().int().min(1).max(28),
      }),
    }),
    /** The agents' names. Each gets a profile with the demo's adapter. */
    agents: z.array(z.string()).min(1),
    tickets: z.array(ticketSchema).min(1),
  })
  .superRefine((script, context) => {
    const ids = script.tickets.map((ticket) => ticket.id);
    script.tickets.forEach((ticket, index) => {
      const expected = `${script.board.key}-${index + 1}`;
      if (ticket.id !== expected) {
        context.addIssue({
          code: 'custom',
          path: ['tickets', index, 'id'],
          message: `must be ${expected}: tickets are created in order, so their ids are`,
        });
      }
      for (const id of ticket.depends_on) {
        if (ids.indexOf(id) < 0 || ids.indexOf(id) >= index) {
          context.addIssue({
            code: 'custom',
            path: ['tickets', index, 'depends_on'],
            message: `${id} must be a ticket before ${ticket.id}`,
          });
        }
      }
      const agent = ticket.assignee?.startsWith('agent:')
        ? ticket.assignee.slice('agent:'.length)
        : undefined;
      if (agent !== undefined && !script.agents.includes(agent)) {
        context.addIssue({
          code: 'custom',
          path: ['tickets', index, 'assignee'],
          message: `names ${agent}, which is not one of the demo's agents`,
        });
      }
      if ((agent !== undefined) !== (ticket.script !== undefined)) {
        context.addIssue({
          code: 'custom',
          path: ['tickets', index, 'script'],
          message: 'a ticket has a script exactly when an agent of the demo is assigned it',
        });
      }
      const blocks = ticket.script?.calls.some((call) =>
        call.steps.some((step) => 'block' in step),
      );
      if (blocks === true && ticket.script?.answer === undefined) {
        context.addIssue({
          code: 'custom',
          path: ['tickets', index, 'script', 'answer'],
          message: 'a ticket whose agent asks a question needs the answer',
        });
      }
    });
  });

export type DemoScript = z.infer<typeof demoScriptSchema>;

/** Reads the script, or says plainly what is wrong with it. */
export function parseDemoScript(json: string): DemoScript {
  const parsed = demoScriptSchema.safeParse(JSON.parse(json));
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue?.path.join('.') ?? '';
    throw new Error(`The demo's script is not valid: ${where} ${issue?.message ?? ''}`.trim());
  }
  return parsed.data;
}

/** The step's file in the template: what a write copies. */
export function workFile(
  ticket: string,
  step: { write: string; from?: string | undefined },
): string {
  return `${DEMO_WORK}/${step.from ?? ticket}/${step.write}`;
}
