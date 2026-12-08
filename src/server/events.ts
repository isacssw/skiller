// The gateway's event log, ported from Serra: every change on the team server, numbered. A Mac that loses its
// connection comes back with the last number it saw (Last-Event-ID) and gets what it missed, in order; one that was
// away longer than the log keeps is told to reload (`reset`) instead of seeing a gap. An event names what changed
// (`proposal`, `skill`, `suite`, `run`, `members`, `settings`) and an id, never content: each Mac reads what it may see.

export type TeamEvent = { seq: number; kind: string; id: string | null };

export type EventLog = {
  publish(kind: string, id?: string | null): TeamEvent;
  /** The events after `seq`, or null when some of them are no longer kept. */
  since(seq: number): TeamEvent[] | null;
  /** The newest number given out, 0 before the first event. */
  last(): number;
  subscribe(listener: (event: TeamEvent) => void): () => void;
};

export const eventLog = (keep = 500): EventLog => {
  const events: TeamEvent[] = [];
  const listeners = new Set<(event: TeamEvent) => void>();
  let seq = 0;
  return {
    publish(kind, id = null) {
      const event = { seq: ++seq, kind, id };
      events.push(event);
      if (events.length > keep) events.splice(0, events.length - keep);
      for (const listener of [...listeners]) {
        try { listener(event); } catch { /* one stream's failure is not the others' */ }
      }
      return event;
    },
    since(after) {
      if (after >= seq) return [];
      const oldest = events[0]?.seq ?? seq + 1;
      if (after < oldest - 1) return null;
      return events.filter((event) => event.seq > after);
    },
    last: () => seq,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
};
