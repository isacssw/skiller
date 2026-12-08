import { useCallback, useEffect, useRef, useState } from 'react';

const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** Reads `load` now and every `ms` while `going` says so. Returns the latest value and a way to read again. */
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
    const read = () => {
      loadRef.current().then((v) => {
        if (stopped) return;
        setValue(v); setError(undefined);
        if (goingRef.current(v)) timer = setTimeout(read, ms);
      }, (e: unknown) => { if (!stopped) setError(errorText(e)); });
    };
    read();
    return () => { stopped = true; if (timer) clearTimeout(timer); };
  }, [tick, ms]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  const set = useCallback((v: T) => { setValue(v); setTick((t) => t + 1); }, []);
  return { value, error, reload, set };
}
