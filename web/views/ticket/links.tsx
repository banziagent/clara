/**
 * What a ticket waits for and what waits for it (SPEC D7, "dependencies"), with its notes to
 * related tickets. Each linked ticket opens in the panel; a dependency or note can be taken
 * away or added here. What waits for this ticket is set on those tickets, so it only shows.
 */
import { useState } from 'preact/hooks';
import type { TicketDetail } from '../../client/types.js';
import { Button, Hidden } from '../../components/ui.js';
import { CloseIcon, StatusIcon } from '../../icons.js';
import { statusLabel } from '../../lib/format.js';
import { type LinkKind, linkTickets } from '../../state/actions.js';
import { useClara } from '../../state/context.js';
import { formatRoute } from '../../state/router.js';
import type { Front } from './panel.js';

const KINDS: { kind: LinkKind; title: string; add: string }[] = [
  { kind: 'depends_on', title: 'Waits for', add: 'Depends on' },
  { kind: 'relates', title: 'Related', add: 'Relates to' },
  { kind: 'duplicates', title: 'Duplicate of', add: 'Duplicates' },
];

/** One linked ticket: its status, id and title, opening it in the panel. */
function Linked({
  id,
  waiting,
  onRemove,
  removeLabel,
}: {
  id: string;
  waiting?: boolean;
  onRemove?: () => void;
  removeLabel?: string;
}) {
  const { store, router } = useClara();
  const card = store.byId.value.get(id);
  return (
    <li class="link-row">
      <a
        class="link-ticket"
        href={formatRoute({ ...router.route.value, ticket: id })}
        aria-describedby={waiting === true ? `${id}-waiting` : undefined}
      >
        {card === undefined ? null : <StatusIcon status={card.status} size={14} />}
        <span class="link-id">{id}</span>
        <span class="link-title">{card?.title ?? 'Archived or not on the board'}</span>
        {card === undefined ? null : <Hidden>, {statusLabel(card.status)}</Hidden>}
      </a>
      {waiting === true ? (
        <span class="link-waiting" id={`${id}-waiting`}>
          Not done
        </span>
      ) : null}
      {onRemove === undefined ? null : (
        <Button
          kind="quiet"
          size="sm"
          icon={<CloseIcon size={14} />}
          aria-label={removeLabel}
          title={removeLabel}
          onClick={onRemove}
        />
      )}
    </li>
  );
}

export function Links({
  front,
  detail,
  live,
}: {
  front: Front;
  detail: TicketDetail | undefined;
  live: boolean;
}) {
  const clara = useClara();
  const [kind, setKind] = useState<LinkKind>('depends_on');
  const [target, setTarget] = useState('');
  const [adding, setAdding] = useState(false);
  const waiting = new Set(detail?.waiting_for ?? front.depends_on);
  const blocks = detail?.blocks ?? [];
  const lists: Record<LinkKind, readonly string[]> = {
    depends_on: front.depends_on,
    relates: front.links.relates,
    duplicates: front.links.duplicates,
  };
  const empty = KINDS.every(({ kind: each }) => lists[each].length === 0) && blocks.length === 0;
  const formId = `${front.id}-link`;

  const add = async () => {
    const value = target.trim().toUpperCase();
    if (value === '' || adding) return;
    setAdding(true);
    const done = await linkTickets(clara, front.id, kind, value, true);
    setAdding(false);
    if (done) setTarget('');
  };

  return (
    <>
      {empty ? <p class="panel-none">No dependencies or links.</p> : null}
      {KINDS.map(({ kind: each, title }) =>
        lists[each].length === 0 ? null : (
          <div class="link-group" key={each}>
            <h4 class="link-group-title">{title}</h4>
            <ul class="link-list">
              {lists[each].map((id) => (
                <Linked
                  key={id}
                  id={id}
                  waiting={each === 'depends_on' && waiting.has(id)}
                  {...(live
                    ? {
                        onRemove: () => void linkTickets(clara, front.id, each, id, false),
                        removeLabel:
                          each === 'depends_on'
                            ? `Stop ${front.id} depending on ${id}`
                            : `Remove the link to ${id}`,
                      }
                    : {})}
                />
              ))}
            </ul>
          </div>
        ),
      )}
      {blocks.length === 0 ? null : (
        <div class="link-group">
          <h4 class="link-group-title">Holds up</h4>
          <ul class="link-list">
            {blocks.map((id) => (
              <Linked key={id} id={id} />
            ))}
          </ul>
        </div>
      )}
      {live ? (
        <form
          class="link-add"
          onSubmit={(event) => {
            event.preventDefault();
            void add();
          }}
        >
          <label class="visually-hidden" for={`${formId}-kind`}>
            Kind of link
          </label>
          <select
            id={`${formId}-kind`}
            class="select select-sm"
            value={kind}
            onChange={(event) => setKind(event.currentTarget.value as LinkKind)}
          >
            {KINDS.map((each) => (
              <option key={each.kind} value={each.kind}>
                {each.add}
              </option>
            ))}
          </select>
          <label class="visually-hidden" for={`${formId}-target`}>
            Ticket to link
          </label>
          <input
            id={`${formId}-target`}
            class="input input-sm link-target"
            value={target}
            placeholder="Ticket id"
            autoComplete="off"
            spellcheck={false}
            onInput={(event) => setTarget(event.currentTarget.value)}
          />
          <Button size="sm" type="submit" disabled={target.trim() === '' || adding}>
            Link
          </Button>
        </form>
      ) : null}
    </>
  );
}
