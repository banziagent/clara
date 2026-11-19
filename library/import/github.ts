/**
 * GitHub Issues, from the GitHub CLI:
 *
 *     gh issue list --state all --limit 10000 \
 *       --json number,title,body,labels,state,assignees,milestone > issues.json
 *
 * The fields are those `gh issue list --help` lists under JSON FIELDS: `labels` holds objects
 * with a `name`, `assignees` objects with a `login`, `milestone` an object with a `title` or
 * null, and `state` is OPEN or CLOSED. The REST API's issue list (`state` open or closed,
 * pull requests mixed in with a `pull_request` key) reads the same way, and its pull
 * requests are skipped.
 *
 * | GitHub                                  | Clara                         |
 * | --------------------------------------- | ----------------------------- |
 * | CLOSED                                  | done                          |
 * | CLOSED as not planned (`stateReason`)   | done, labelled cancelled      |
 * | OPEN with a label "status: <name>"      | that status                   |
 * | OPEN labelled blocked / in progress     | blocked / in_progress         |
 * | OPEN                                    | todo                          |
 * | label bug / enhancement / epic / ...    | bug / story / epic / ...      |
 * | label P0..P3 or "priority: high"        | p0..p3                        |
 * | milestone "v1.2"                        | label "milestone:v1.2"        |
 *
 * The issue number is the original id. The body stays the description as written: its
 * checkboxes are a person's notes in GitHub, not criteria Clara should tick off.
 */
import { fail } from '../errors.js';
import {
  asText,
  type Collector,
  isRecord,
  onlyFile,
  parseJson,
  priorityFromLabels,
  statusFromLabels,
  typeFromLabels,
} from './fields.js';

const HINT =
  'Export the issues with `gh issue list --state all --limit 10000 --json number,title,body,labels,state,assignees,milestone > issues.json` and import that file.';

/** The names in a list of objects such as `[{ name: 'bug' }]`, or of plain strings. */
function names(value: unknown, key: string): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((entry) => (isRecord(entry) ? asText(entry[key]) : asText(entry)))
    .filter((name) => name.trim() !== '');
}

/** Reads the JSON array `gh issue list --json` prints. */
export function readGithub(files: Record<string, string>, out: Collector): void {
  const data = parseJson('github', onlyFile('github', files, HINT), HINT);
  if (!Array.isArray(data)) {
    throw fail('INVALID_INPUT', 'The GitHub Issues file is not a list of issues.', HINT);
  }
  for (const [index, issue] of data.entries()) {
    if (!isRecord(issue)) {
      out.skip(undefined, `Entry ${index + 1} is not an issue.`);
      continue;
    }
    const id = asText(issue.number);
    if (!/^[1-9][0-9]*$/.test(id)) {
      out.skip(id || undefined, `Entry ${index + 1} has no issue number.`);
      continue;
    }
    if (issue.pull_request !== undefined || issue.isPullRequest === true) {
      out.skip(id, 'It is a pull request, not an issue.');
      continue;
    }
    const labels = names(issue.labels, 'name');
    const closed = asText(issue.state).toUpperCase() === 'CLOSED';
    const notPlanned = asText(issue.stateReason).toUpperCase().replace(/ /g, '_') === 'NOT_PLANNED';
    const milestone = isRecord(issue.milestone) ? asText(issue.milestone.title).trim() : '';
    out.add({
      original_id: id,
      title: asText(issue.title),
      type: typeFromLabels(labels),
      status: closed ? 'done' : (statusFromLabels(labels) ?? 'todo'),
      priority: priorityFromLabels(labels),
      assignees: names(issue.assignees, 'login'),
      labels: [
        ...labels,
        ...(milestone ? [`milestone:${milestone}`] : []),
        ...(closed && notPlanned ? ['cancelled'] : []),
      ],
      description: asText(issue.body),
    });
  }
}
