/**
 * The page `clara serve` hands a browser, and the page `clara export --static` writes. Served,
 * it takes the key from the link, connects to the server it came from, and follows the board.
 * Exported, it holds a snapshot of the board and shows that, asking nothing of the network
 * (D-132). Everything here is wiring; the parts live in `state/`, `shell/` and `views/`, and an
 * app that embeds Clara wires them its own way.
 */
import { render } from 'preact';
import { SNAPSHOT_ELEMENT } from '../library/export/snapshot.js';
import { httpClient } from './client/http.js';
import { takeKey } from './client/key.js';
import { readTheme } from './lib/theme.js';
import { App } from './shell/app.js';
import type { Clara } from './state/context.js';
import { windowRouter } from './state/router.js';
import { createStore, type Store } from './state/store.js';
import { createUi } from './state/ui.js';
import { BUILT_VIEWS, SNAPSHOT_VIEWS } from './views/index.js';
import { TicketPanel } from './views/ticket/panel.js';

/** This browser's storage, or nothing when it is switched off. */
function storage(): Storage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

/** The board `clara serve` follows, through the server this page came from. */
function servedStore(kept: Storage | undefined): Store {
  const key = takeKey(location, (url) => history.replaceState(null, '', url), kept);
  // A new link pasted into this tab, after the server started again with a new key, changes
  // only what follows `#`, and a browser does not load a page again for that. Loading it again
  // here lets the lines above take the new key, with storage on or off.
  window.addEventListener('hashchange', () => {
    if (location.hash.startsWith('#key=')) location.reload();
  });
  return createStore(httpClient({ base: new URL('./', location.href).href, key }));
}

/**
 * The board as the snapshot in this page holds it. Its reader comes in a chunk of its own, so a
 * served page never fetches it. The clock stands at the moment the snapshot was taken, so
 * "two days ago" means two days before then.
 */
async function snapshotStore(text: string): Promise<Store> {
  const { readSnapshot, snapshotClient, unreadableClient } = await import('./client/snapshot.js');
  const read = readSnapshot(text);
  if ('problem' in read) return createStore(unreadableClient(read.problem));
  const { at, commit } = read.snapshot;
  const moment = Date.parse(at);
  return createStore(snapshotClient(read.snapshot), {
    readOnly: { at, ...(commit !== undefined && { commit }) },
    now: () => moment,
  });
}

const kept = storage();
const data = document.getElementById(SNAPSHOT_ELEMENT);
const store = data === null ? servedStore(kept) : await snapshotStore(data.textContent ?? '');
const clara: Clara = { store, router: windowRouter(), ui: createUi(readTheme(kept)) };
clara.store.start();

// Browser notifications, once a person turned them on in Settings (D14): the code that shows
// them is fetched only then. A snapshot has no live events to notify of.
try {
  if (data === null && 'Notification' in window && kept?.getItem('clara.notifications') === 'on') {
    void import('./lib/alerts.js').then((alerts) => alerts.follow(clara));
  }
} catch {
  // Storage refused to be read: they stay off until turned on again.
}

const mount = document.getElementById('clara');
if (mount !== null) {
  render(
    <App
      clara={clara}
      views={data === null ? BUILT_VIEWS : SNAPSHOT_VIEWS}
      panel={TicketPanel}
      {...(kept === undefined ? {} : { storage: kept })}
      root={document.documentElement}
    />,
    mount,
  );
}
