/**
 * The vault as a file tree, as an editor's side bar shows a project (D-165): folders that open
 * and close, each with how many notes it holds, and every note a link. It is the keyboard's way
 * to every note the graph draws, so each folder is a button and each note a link in a list.
 */
import { ChevronDownIcon, ChevronRightIcon, FolderIcon, NoteIcon } from '../../icons.js';
import { type MapNote, noteHref, type TreeEntry } from './facts.js';

function count(entry: TreeEntry, kept: ReadonlySet<string> | undefined): number {
  if (entry.note !== undefined) return kept === undefined || kept.has(entry.path) ? 1 : 0;
  return entry.children.reduce((sum, child) => sum + count(child, kept), 0);
}

export interface FileTreeProps {
  entries: TreeEntry[];
  open: ReadonlySet<string>;
  selected: string | undefined;
  /** The notes the find box keeps, or undefined when nothing is being found. */
  kept: ReadonlySet<string> | undefined;
  onToggle(path: string): void;
  onPick(note: MapNote, event: MouseEvent): void;
}

function Entries({ entries, depth, ...props }: FileTreeProps & { depth: number }) {
  const { kept } = props;
  return (
    <ul class="brain-tree-list">
      {entries.map((entry) => {
        const indent = { '--brain-depth': String(depth) };
        if (entry.note !== undefined) {
          if (kept !== undefined && !kept.has(entry.path)) return null;
          const here = entry.path === props.selected;
          const note = entry.note;
          return (
            <li key={entry.path}>
              <a
                class={[
                  'brain-tree-row brain-tree-note',
                  here ? 'brain-tree-here' : '',
                  note.virtual === true ? 'brain-tree-virtual' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                style={indent}
                href={noteHref(entry.path)}
                aria-current={here ? 'page' : undefined}
                title={[
                  note.title === entry.name ? entry.path : `${note.title} (${entry.path})`,
                  note.virtual === true ? 'not written yet' : '',
                ]
                  .filter(Boolean)
                  .join(', ')}
                onClick={(event) => props.onPick(note, event)}
              >
                <NoteIcon class={`brain-tree-icon brain-kind-${note.kind}`} />
                <span class="brain-tree-name">{entry.name}</span>
              </a>
            </li>
          );
        }
        const holds = count(entry, kept);
        if (kept !== undefined && holds === 0) return null;
        const expanded = kept !== undefined || props.open.has(entry.path);
        return (
          <li key={entry.path}>
            <button
              type="button"
              class="brain-tree-row brain-tree-folder"
              style={indent}
              aria-expanded={expanded}
              onClick={() => props.onToggle(entry.path)}
            >
              {expanded ? (
                <ChevronDownIcon class="brain-tree-chevron" />
              ) : (
                <ChevronRightIcon class="brain-tree-chevron" />
              )}
              <FolderIcon class="brain-tree-icon" />
              <span class="brain-tree-name">
                {depth === 0 ? (FOLDER_NAMES[entry.name] ?? entry.name) : entry.name}
              </span>
              <span class="brain-tree-count">{holds}</span>
            </button>
            {expanded ? <Entries {...props} entries={entry.children} depth={depth + 1} /> : null}
          </li>
        );
      })}
    </ul>
  );
}

/** The repository's own folders by what they hold; every other folder by its own name. */
const FOLDER_NAMES: Record<string, string> = { '@repo': 'Repository', '@code': 'Code' };

export function FileTree(props: FileTreeProps) {
  return (
    <nav class="brain-tree" aria-label="Notes">
      <Entries {...props} depth={0} />
    </nav>
  );
}
