/**
 * The header's query as a filter on a view: the tickets it matches, asked of the board
 * again whenever the board changes. While a new answer is on its way the last one stays, so
 * the view never blanks; a query the board cannot read comes back as its refusal.
 */
import { useEffect, useState } from 'preact/hooks';
import type { CallError } from '../client/types.js';
import type { Clara } from '../state/context.js';
import { isRefusal } from '../state/store.js';

export interface Filtered {
  query: string;
  ids?: ReadonlySet<string>;
  refusal?: CallError;
}

export function useFilter(clara: Clara, query: string, version: string | undefined): Filtered {
  const [found, setFound] = useState<Filtered>({ query: '' });
  useEffect(() => {
    if (query === '') {
      setFound({ query: '' });
      return;
    }
    let current = true;
    void clara.store
      .read<{ tickets: { id: string }[] }>('ticket.list', { query })
      .then((answer) => {
        if (!current) return;
        setFound(
          isRefusal(answer)
            ? { query, refusal: answer }
            : { query, ids: new Set(answer.tickets.map((ticket) => ticket.id)) },
        );
      });
    return () => {
      current = false;
    };
  }, [clara, query, version]);
  return query === '' ? { query } : found;
}
