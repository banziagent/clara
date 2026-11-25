/**
 * The two ways of looking at the board's work (D-164): its columns, and the graph of what each
 * ticket waits for. Graph left the sidebar; this switch, the palette and `g g` reach it.
 */
import { ViewTabs } from '../../components/view-tabs.js';
import { formatRoute } from '../../state/router.js';

export function BoardLook({ here }: { here: 'board' | 'graph' }) {
  return (
    <ViewTabs
      label="Look at the work as"
      tabs={[
        {
          href: formatRoute({ view: 'board', params: {} }),
          title: 'Columns',
          here: here === 'board',
        },
        {
          href: formatRoute({ view: 'graph', params: {} }),
          title: 'Graph',
          here: here === 'graph',
        },
      ]}
    />
  );
}
