/**
 * A Trello board's JSON export (the board menu, then Print, export and share, then
 * "Export as JSON"). It is the board object of Trello's REST API with its parts inlined, as
 * Trello's object definitions describe them (developer.atlassian.com/cloud/trello/guides/
 * rest-api/object-definitions): `cards` (`id`, `name`, `desc`, `closed`, `idList`,
 * `idLabels`, `idMembers`, `idChecklists`, `due`), `lists` (`id`, `name`, `closed`),
 * `labels` (`id`, `name`, `color`), `checklists` (`id`, `idCard`, `checkItems` with `name`
 * and `pos`) and `members` (`id`, `username`).
 *
 * | Trello                                          | Clara                        |
 * | ----------------------------------------------- | ---------------------------- |
 * | list "Done", "Complete", "Shipped"              | done                         |
 * | list "Doing", "In Progress", "WIP"              | in_progress                  |
 * | list "Review", "QA", "Testing"                  | in_review                    |
 * | list "Blocked", "On Hold"                       | blocked                      |
 * | list "Backlog", "Icebox", "Someday"             | backlog                      |
 * | list "To Do", "Next", or any other name         | todo                         |
 * | an archived card, or a card in an archived list | skipped                      |
 * | label Bug / Feature / Epic ...                  | bug / story / epic ...       |
 * | label "P1" or "Priority: High"                  | p1                           |
 * | checklist items                                 | criteria, in checklist order, unchecked |
 * | members                                         | assignee, by username        |
 *
 * Archived cards are skipped, not imported as done: Trello archives what is finished and
 * what was abandoned alike, and a skipped card is listed in the report where a person can
 * see it. A label with no name is only a colour and is not kept.
 */
import { fail } from '../errors.js';
import {
  asText,
  type Collector,
  isRecord,
  onlyFile,
  parseJson,
  priorityFromLabels,
  statusFromName,
  typeFromLabels,
} from './fields.js';

const HINT =
  'In Trello, open the board menu, choose "Print, export and share", then "Export as JSON", and import that file.';

type Entry = Record<string, unknown>;

function records(value: unknown): Entry[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

function byId(entries: readonly Entry[]): Map<string, Entry> {
  return new Map(entries.map((entry) => [asText(entry.id), entry]));
}

function ids(value: unknown): string[] {
  return Array.isArray(value) ? value.map(asText) : [];
}

/** Reads a Trello board export. A file that is not a board with cards is refused. */
export function readTrello(files: Record<string, string>, out: Collector): void {
  const board = parseJson('trello', onlyFile('trello', files, HINT), HINT);
  if (!isRecord(board) || !Array.isArray(board.cards)) {
    throw fail('INVALID_INPUT', 'The Trello file is not a board export: it has no "cards".', HINT);
  }
  const lists = byId(records(board.lists));
  const labels = byId(records(board.labels));
  const members = byId(records(board.members));
  const checklists = records(board.checklists).sort((a, b) => Number(a.pos) - Number(b.pos));
  for (const [index, card] of board.cards.entries()) {
    if (!isRecord(card) || asText(card.id) === '') {
      out.skip(undefined, `Card ${index + 1} has no id.`);
      continue;
    }
    const id = asText(card.id);
    const list = lists.get(asText(card.idList));
    if (card.closed === true) {
      out.skip(id, 'It is archived in Trello.');
      continue;
    }
    if (list?.closed === true) {
      out.skip(id, `Its list "${asText(list.name)}" is archived in Trello.`);
      continue;
    }
    const names = ids(card.idLabels)
      .map((labelId) => asText(labels.get(labelId)?.name))
      .filter((name) => name.trim() !== '');
    const criteria = checklists
      .filter((checklist) => asText(checklist.idCard) === id)
      .flatMap((checklist) =>
        records(checklist.checkItems)
          .sort((a, b) => Number(a.pos) - Number(b.pos))
          .map((item) => asText(item.name)),
      );
    out.add({
      original_id: id,
      title: asText(card.name),
      type: typeFromLabels(names),
      status: statusFromName(asText(list?.name)) ?? 'todo',
      priority: priorityFromLabels(names),
      assignees: ids(card.idMembers).map((memberId) => asText(members.get(memberId)?.username)),
      labels: names,
      description: asText(card.desc),
      criteria,
      due: asText(card.due),
    });
  }
}
