/**
 * The page `clara serve` hands a browser. It takes the key from the link, connects to the
 * server it came from, and draws the board. Everything here is wiring; the parts live in
 * `state/`, `shell/` and `views/`, and an app that embeds Clara wires them its own way.
 */
import { render } from 'preact';
import { httpClient } from './client/http.js';
import { takeKey } from './client/key.js';
import { readTheme } from './lib/theme.js';
import { App } from './shell/app.js';
import type { Clara } from './state/context.js';
import { windowRouter } from './state/router.js';
import { createStore } from './state/store.js';
import { createUi } from './state/ui.js';
import { BUILT_VIEWS } from './views/index.js';
import { TicketPanel } from './views/ticket/panel.js';

/** This browser's storage, or nothing when it is switched off. */
function storage(): Storage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

const kept = storage();
const key = takeKey(location, (url) => history.replaceState(null, '', url), kept);

// A new link pasted into this tab, after the server started again with a new key, changes only
// what follows `#`, and a browser does not load a page again for that. Loading it again here
// lets the lines above take the new key, with storage on or off.
window.addEventListener('hashchange', () => {
  if (location.hash.startsWith('#key=')) location.reload();
});
const client = httpClient({ base: new URL('./', location.href).href, key });
const clara: Clara = {
  store: createStore(client),
  router: windowRouter(),
  ui: createUi(readTheme(kept)),
};
clara.store.start();

const mount = document.getElementById('clara');
if (mount !== null) {
  render(
    <App
      clara={clara}
      views={BUILT_VIEWS}
      panel={TicketPanel}
      {...(kept === undefined ? {} : { storage: kept })}
      root={document.documentElement}
    />,
    mount,
  );
}
