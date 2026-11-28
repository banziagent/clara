/**
 * Starting, renaming and deleting a note from the Brain page. Each is one operation: a new note
 * is `brain.write` with no version, so a name that is taken is refused, never written over; a
 * rename is `brain.rename`, which points every link at the new place in the same commit; and a
 * delete is `brain.delete`, which Undo brings back.
 */
import { useState } from 'preact/hooks';
import { Dialog } from '../../components/dialog.js';
import { Button, Field } from '../../components/ui.js';
import { plural } from '../../lib/format.js';
import { useClara } from '../../state/context.js';
import { isRefusal } from '../../state/store.js';
import { bareNotePath, TEMPLATES, type Template, templatePath, templateText } from './templates.js';

/** Today on this machine, as the board writes a date. */
function today(): string {
  return new Date().toLocaleDateString('en-CA');
}

export function NewNoteDialog({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose(): void;
  onCreated(path: string): void;
}) {
  const { store } = useClara();
  const [kind, setKind] = useState<Template>('note');
  const [name, setName] = useState('');
  const [error, setError] = useState<string>();
  const [sending, setSending] = useState(false);
  const day = today();
  const path = templatePath(kind, name, day);

  const create = async () => {
    if (sending) return;
    if (path === undefined) {
      setError('Give it a name with a letter or a number in it.');
      return;
    }
    setSending(true);
    const result = await store.act<{ path: string }>(
      'brain.write',
      { path, text: templateText(kind, name, day) },
      { quiet: true },
    );
    setSending(false);
    if (isRefusal(result)) {
      setError(
        result.code === 'STALE_EDIT'
          ? `There is already a note at ${path}. Give this one another name.`
          : result.message,
      );
      return;
    }
    store.notify({ tone: 'info', message: 'Note created.' });
    setName('');
    setError(undefined);
    onCreated(result.value.path);
  };

  return (
    <Dialog
      open={open}
      title="New note"
      size="sm"
      onClose={onClose}
      footer={
        <>
          <Button kind="quiet" onClick={onClose}>
            Cancel
          </Button>
          <Button kind="primary" type="submit" form="brain-new-form" disabled={sending}>
            Create
          </Button>
        </>
      }
    >
      <form
        id="brain-new-form"
        class="form"
        onSubmit={(event) => {
          event.preventDefault();
          void create();
        }}
      >
        <fieldset class="settings-choices">
          <legend class="field-label">Kind</legend>
          {TEMPLATES.map((each) => (
            <label key={each.kind} class="settings-choice">
              <input
                type="radio"
                name="brain-kind"
                value={each.kind}
                checked={kind === each.kind}
                onChange={() => setKind(each.kind)}
              />
              <span class="settings-choice-text">
                <span class="settings-choice-title">{each.label}</span>
                <span class="settings-choice-help">{each.about}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <Field
          id="brain-new-name"
          label="Name"
          hint={path === undefined ? 'Such as Sprint 2 planning.' : `Saved as ${path}`}
          {...(error === undefined ? {} : { error })}
        >
          <input
            id="brain-new-name"
            class="input"
            value={name}
            autoFocus
            maxLength={200}
            aria-describedby="brain-new-name-hint"
            onInput={(event) => {
              setName((event.currentTarget as HTMLInputElement).value);
              setError(undefined);
            }}
          />
        </Field>
      </form>
    </Dialog>
  );
}

export function RenameNoteDialog({
  path,
  version,
  onClose,
  onRenamed,
}: {
  path: string;
  version: string | undefined;
  onClose(): void;
  onRenamed(to: string): void;
}) {
  const { store } = useClara();
  const [to, setTo] = useState(bareNotePath(path));
  const [error, setError] = useState<string>();
  const [sending, setSending] = useState(false);

  const rename = async () => {
    if (sending) return;
    if (to.trim() === '' || to.trim() === bareNotePath(path)) {
      onClose();
      return;
    }
    setSending(true);
    const result = await store.act<{ to: string; left: string[] }>(
      'brain.rename',
      { path, to: to.trim(), ...(version === undefined ? {} : { version }) },
      { quiet: true, done: 'Note moved, and the links to it with it.', undo: true },
    );
    setSending(false);
    if (isRefusal(result)) {
      setError(result.message);
      return;
    }
    const { left } = result.value;
    if (left.length > 0) {
      store.notify({
        tone: 'info',
        message: `Links in ${plural(left.length, 'ticket')} still name the old place.`,
        hint: `${left.join(', ')} change through their own commands.`,
      });
    }
    onRenamed(result.value.to);
  };

  return (
    <Dialog
      open
      title="Rename or move the note"
      size="sm"
      onClose={onClose}
      footer={
        <>
          <Button kind="quiet" onClick={onClose}>
            Cancel
          </Button>
          <Button kind="primary" type="submit" form="brain-rename-form" disabled={sending}>
            Rename
          </Button>
        </>
      }
    >
      <form
        id="brain-rename-form"
        class="form"
        onSubmit={(event) => {
          event.preventDefault();
          void rename();
        }}
      >
        <Field
          id="brain-rename-to"
          label="New path"
          hint="A folder and a name, such as people/ada-lovelace. Every link to the note follows it."
          {...(error === undefined ? {} : { error })}
        >
          <input
            id="brain-rename-to"
            class="input"
            value={to}
            autoFocus
            spellcheck={false}
            maxLength={300}
            aria-describedby="brain-rename-to-hint"
            onInput={(event) => {
              setTo((event.currentTarget as HTMLInputElement).value);
              setError(undefined);
            }}
          />
        </Field>
      </form>
    </Dialog>
  );
}

export function DeleteNoteDialog({
  path,
  version,
  linkedFrom,
  onClose,
  onDeleted,
}: {
  path: string;
  version: string | undefined;
  linkedFrom: number;
  onClose(): void;
  onDeleted(): void;
}) {
  const { store } = useClara();
  const [sending, setSending] = useState(false);

  const remove = async () => {
    if (sending) return;
    setSending(true);
    const result = await store.act(
      'brain.delete',
      { path, ...(version === undefined ? {} : { version }) },
      { done: `Deleted ${path}.`, undo: true },
    );
    setSending(false);
    if (!isRefusal(result)) onDeleted();
  };

  return (
    <Dialog
      open
      title="Delete the note?"
      size="sm"
      onClose={onClose}
      footer={
        <>
          <Button kind="quiet" onClick={onClose} autoFocus>
            Cancel
          </Button>
          <Button kind="danger" disabled={sending} onClick={() => void remove()}>
            Delete
          </Button>
        </>
      }
    >
      <p>
        <code>{path}</code> leaves the brain.{' '}
        {linkedFrom === 0
          ? 'No note links to it.'
          : `${plural(linkedFrom, 'note')} link to it; those links will lead to a page not written yet.`}{' '}
        Undo brings it back.
      </p>
    </Dialog>
  );
}
