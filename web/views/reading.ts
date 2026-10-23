/**
 * A reading of the board that the page does not hold, such as a ticket's text or a sprint's
 * days, asked for again whenever `key` changes. While a new reading is on its way the last
 * one stays, so nothing blinks; a reading for another subject is never shown for this one.
 */
import { useEffect, useState } from 'preact/hooks';
import type { CallError } from '../client/types.js';
import type { Clara } from '../state/context.js';

export function useReading<T>(
  clara: Clara,
  id: string,
  name: string,
  input: Record<string, unknown>,
  key: string,
): T | CallError | undefined {
  const [reading, setReading] = useState<{ id: string; value: T | CallError } | undefined>();
  useEffect(() => {
    let current = true;
    void clara.store.read<T>(name, input).then((value) => {
      if (current) setReading({ id, value });
    });
    return () => {
      current = false;
    };
    // `input` is made from `id`, which `key` carries.
  }, [clara, id, name, key]);
  return reading?.id === id ? reading.value : undefined;
}
