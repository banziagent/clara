/**
 * Adding a ticket (`c`). The few fields a ticket starts with; everything else is set later
 * from the ticket itself. A refusal stays in the form beside what was typed.
 */
import { useState } from 'preact/hooks';
import { Dialog } from '../components/dialog.js';
import { Button, Field } from '../components/ui.js';
import { PRIORITIES, priorityLabel, statusLabel } from '../lib/format.js';
import { useClara } from '../state/context.js';
import { isRefusal } from '../state/store.js';
import type { NewTicket } from '../state/ui.js';

const TYPES = ['task', 'story', 'bug', 'chore', 'spike', 'epic'] as const;
const TYPE_LABELS: Record<(typeof TYPES)[number], string> = {
  task: 'Task',
  story: 'Story',
  bug: 'Bug',
  chore: 'Chore',
  spike: 'Spike',
  epic: 'Epic',
};

/** The criteria as typed, one per line, without blank lines or list marks. */
export function criteriaOf(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.replace(/^\s*(?:[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)?/, '').trim())
    .filter((line) => line !== '');
}

function Form({ start, onDone }: { start: NewTicket; onDone(): void }) {
  const clara = useClara();
  const { store, router } = clara;
  const [title, setTitle] = useState('');
  const [type, setType] = useState<(typeof TYPES)[number]>('task');
  const [priority, setPriority] = useState('p2');
  const [status, setStatus] = useState<'todo' | 'backlog'>(start.status ?? 'todo');
  const [description, setDescription] = useState('');
  const [criteria, setCriteria] = useState('');
  const [error, setError] = useState<{ message: string; hint: string } | undefined>();
  const [busy, setBusy] = useState(false);

  const submit = async (event: Event) => {
    event.preventDefault();
    if (title.trim() === '') {
      setError({ message: 'A ticket needs a title.', hint: 'Say what is to be done in a line.' });
      return;
    }
    setBusy(true);
    const answer = await store.act<{ ticket: { id: string } }>(
      'ticket.create',
      {
        title: title.trim(),
        type,
        priority,
        status,
        description,
        criteria: criteriaOf(criteria),
        ...(start.sprint === undefined ? {} : { sprint: start.sprint }),
      },
      { quiet: true },
    );
    setBusy(false);
    if (isRefusal(answer)) {
      setError({ message: answer.message, hint: answer.hint });
      return;
    }
    const id = answer.value.ticket.id;
    onDone();
    store.notify({
      tone: 'info',
      message: `Added ${id}.`,
      action: { label: 'Open', run: () => router.openTicket(id) },
    });
  };

  return (
    <form class="form" id="new-ticket-form" onSubmit={submit} noValidate>
      <Field
        id="new-title"
        label="Title"
        {...(error === undefined ? {} : { error: `${error.message} ${error.hint}` })}
      >
        <input
          id="new-title"
          class="input input-lg"
          type="text"
          // biome-ignore lint/a11y/noAutofocus: this form is the body of a modal dialog, which opens on its first field (WAI-ARIA dialog pattern), so `c` and then typing writes a ticket.
          autoFocus
          value={title}
          maxLength={200}
          autoComplete="off"
          required
          aria-describedby={error === undefined ? undefined : 'new-title-hint'}
          aria-invalid={error === undefined ? undefined : true}
          placeholder="What is to be done"
          onInput={(event) => {
            setTitle(event.currentTarget.value);
            setError(undefined);
          }}
        />
      </Field>
      <div class="form-row">
        <Field id="new-type" label="Type">
          <select
            id="new-type"
            class="select"
            value={type}
            onChange={(event) => setType(event.currentTarget.value as (typeof TYPES)[number])}
          >
            {TYPES.map((value) => (
              <option key={value} value={value}>
                {TYPE_LABELS[value]}
              </option>
            ))}
          </select>
        </Field>
        <Field id="new-priority" label="Priority">
          <select
            id="new-priority"
            class="select"
            value={priority}
            onChange={(event) => setPriority(event.currentTarget.value)}
          >
            {PRIORITIES.map((value) => (
              <option key={value} value={value}>
                {priorityLabel(value)}
              </option>
            ))}
          </select>
        </Field>
        <Field id="new-status" label="Starts in">
          <select
            id="new-status"
            class="select"
            value={status}
            onChange={(event) => setStatus(event.currentTarget.value as 'todo' | 'backlog')}
          >
            <option value="todo">{statusLabel('todo')}</option>
            <option value="backlog">{statusLabel('backlog')}</option>
          </select>
        </Field>
      </div>
      <Field id="new-description" label="Description" hint="Markdown. Optional.">
        <textarea
          id="new-description"
          class="textarea"
          rows={4}
          value={description}
          aria-describedby="new-description-hint"
          onInput={(event) => setDescription(event.currentTarget.value)}
        />
      </Field>
      <Field
        id="new-criteria"
        label="Acceptance criteria"
        hint="One per line. An agent ticks each one as it goes."
      >
        <textarea
          id="new-criteria"
          class="textarea"
          rows={3}
          value={criteria}
          aria-describedby="new-criteria-hint"
          onInput={(event) => setCriteria(event.currentTarget.value)}
        />
      </Field>
      <footer class="dialog-footer form-footer">
        <Button kind="secondary" onClick={onDone}>
          Cancel
        </Button>
        <Button kind="primary" type="submit" disabled={busy}>
          {busy ? 'Adding…' : 'Add ticket'}
        </Button>
      </footer>
    </form>
  );
}

export function NewTicketDialog() {
  const { ui } = useClara();
  const start = ui.creating.value;
  const close = () => {
    ui.creating.value = undefined;
  };
  return (
    <Dialog open={start !== undefined} title="New ticket" size="md" onClose={close}>
      {start === undefined ? null : <Form start={start} onDone={close} />}
    </Dialog>
  );
}
