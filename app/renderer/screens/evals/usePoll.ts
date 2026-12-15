import { useCallback, useEffect, useRef, useState } from 'react';
import { errorText } from '../../ui/index.ts';

/**
 * Reads `load` now and every `ms` while `going` says so. Returns the latest value and a way to read again. A failed
 * read shows its error and, while the last value read was still going, tries again more slowly (up to 5 s apart).
 */
export function usePoll<T>(load: () => Promise<T>, going: (value: T) => boolean, ms = 500): { value: T | undefined; error: string | undefined; reload: () => void; set: (v: T) => void } {
  const [value, setValue] = useState<T>();
  const [error, setError] = useState<string>();
  const [tick, setTick] = useState(0);
  const loadRef = useRef(load);
  loadRef.current = load;
  const goingRef = useRef(going);
  goingRef.current = going;
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let going = false;
    let failures = 0;
    const read = () => {
      loadRef.current().then((v) => {
        if (stopped) return;
        failures = 0;
        setValue(v); setError(undefined);
        going = goingRef.current(v);
        if (going) timer = setTimeout(read, ms);
      }, (e: unknown) => {
        if (stopped) return;
        setError(errorText(e));
        if (going) timer = setTimeout(read, Math.min(5_000, ms * 2 ** ++failures));
      });
    };
    read();
    return () => { stopped = true; if (timer) clearTimeout(timer); };
  }, [tick, ms]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  const set = useCallback((v: T) => { setValue(v); setTick((t) => t + 1); }, []);
  return { value, error, reload, set };
}
