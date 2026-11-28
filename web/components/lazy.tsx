/**
 * A part of the page fetched the first time it is shown, so the first load stays within its
 * budget (C2: 100 KB gzipped) as views are added. Until the part arrives its place is marked
 * busy; if fetching it fails, the place says so and offers to try again.
 */
import type { ComponentType } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { Button, EmptyState, Skeleton } from './ui.js';

export function lazy<P extends object>(
  load: () => Promise<ComponentType<P>>,
): ComponentType<P> & { preload(): Promise<unknown> } {
  let loaded: ComponentType<P> | undefined;
  let loading: Promise<ComponentType<P>> | undefined;
  const fetchIt = () => {
    loading ??= load().then(
      (component) => {
        loaded = component;
        return component;
      },
      (error: unknown) => {
        // Tried again from the page; until then the place says it did not load.
        loading = undefined;
        throw error;
      },
    );
    return loading;
  };

  function Lazy(props: P) {
    const [component, setComponent] = useState<{ it: ComponentType<P> } | undefined>(
      loaded === undefined ? undefined : { it: loaded },
    );
    const [failed, setFailed] = useState(false);
    useEffect(() => {
      if (component !== undefined || failed) return;
      let live = true;
      fetchIt().then(
        (it) => {
          if (live) setComponent({ it });
        },
        () => {
          if (live) setFailed(true);
        },
      );
      return () => {
        live = false;
      };
    }, [component, failed]);

    if (component !== undefined) {
      const It = component.it;
      return <It {...props} />;
    }
    if (failed) {
      return (
        <EmptyState
          title="This part of the page did not load."
          action={<Button onClick={() => setFailed(false)}>Try again</Button>}
        >
          The server may have stopped; start it again with <code>clara serve</code>.
        </EmptyState>
      );
    }
    return (
      <div class="lazy" aria-busy="true">
        <Skeleton />
      </div>
    );
  }
  return Object.assign(Lazy, { preload: () => fetchIt().catch(() => undefined) });
}
