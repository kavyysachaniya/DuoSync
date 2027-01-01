// Makes the phone's Back button (and the iOS back swipe) close whatever is open on top, instead of leaving the app.
// Every open layer (sheet, popover, sub-screen) owns one browser history entry. Closing a layer from the screen
// removes its entry again, so Back never has "empty" steps to walk through.
import { useEffect, useRef } from 'react';

export interface BackEnv {
  history: Pick<History, 'state' | 'pushState' | 'replaceState' | 'go'>;
  onPop(listener: () => void): void;
  /** Runs after the current batch of opens and closes, so swapping one sheet for another leaves history alone. */
  soon(fn: () => void): void;
  later(fn: () => void, ms: number): void;
}

export interface BackLayer {
  close(): void;
  /** False while the layer must stay open, e.g. during a save. */
  canClose(): boolean;
}

const KEY = 'duoLayer';
/** How long a layer gets to disappear after Back before it is considered to have stayed open. */
const SETTLE_MS = 400;

export function createBackStack(env: BackEnv) {
  const layers: (BackLayer & { closing: boolean })[] = [];
  let depth = 0; // history entries this module has added below the current one
  let travelling = 0; // id of our own history.go() that has not landed yet
  let trips = 0;
  let stalledTrips = 0;
  let queued = false;

  const state = () => (env.history.state ?? {}) as Record<string, unknown>;
  const depthOf = () => Number(state()[KEY]) || 0;

  // An entry left over from before a reload has no layer behind it any more.
  if (depthOf()) env.history.replaceState({ ...state(), [KEY]: 0 }, '');

  function sync() {
    queued = false;
    if (travelling) return;
    const wanted = layers.filter((l) => !l.closing).length;
    while (depth < wanted) {
      stalledTrips = 0;
      depth += 1;
      env.history.pushState({ ...state(), [KEY]: depth }, '');
    }
    if (depth > wanted && stalledTrips < 2) {
      const trip = (travelling = ++trips);
      env.history.go(wanted - depth);
      env.later(() => {
        if (travelling !== trip) return;
        travelling = 0; // the browser never reported arriving: carry on from where we are
        depth = depthOf();
        stalledTrips += 1;
        schedule();
      }, 1000);
    }
  }
  function schedule() {
    if (queued) return;
    queued = true;
    env.soon(sync);
  }

  env.onPop(() => {
    depth = depthOf();
    stalledTrips = 0;
    if (travelling) {
      travelling = 0;
      schedule();
      return;
    }
    // The person pressed Back: close from the top down to the entry they landed on.
    const open = layers.filter((l) => !l.closing);
    if (open.length === 0 && depth > 0) {
      // Stale duoLayer entry from before a page reload; clear it in-place without multi-step back jumps.
      depth = 0;
      env.history.replaceState({ ...state(), [KEY]: 0 }, '');
      schedule();
      return;
    }
    for (let i = open.length - 1; i >= depth; i--) {
      const layer = open[i];
      if (!layer.canClose()) break;
      layer.closing = true;
      layer.close();
      env.later(() => {
        layer.closing = false;
        schedule();
      }, SETTLE_MS);
    }
    schedule();
  });

  return {
    /** Adds a layer on top; call the returned function when it closes. */
    add(layer: BackLayer): () => void {
      const entry = { close: () => layer.close(), canClose: () => layer.canClose(), closing: false };
      layers.push(entry);
      schedule();
      return () => {
        const at = layers.indexOf(entry);
        if (at >= 0) layers.splice(at, 1);
        schedule();
      };
    },
  };
}

let browserStack: ReturnType<typeof createBackStack> | null = null;
function stack() {
  browserStack ??= createBackStack({
    history: window.history,
    onPop: (listener) => window.addEventListener('popstate', listener),
    soon: (fn) => queueMicrotask(fn),
    later: (fn, ms) => void window.setTimeout(fn, ms),
  });
  return browserStack;
}

/** While `open` is true, Back calls `onClose` instead of navigating away. */
export function useBackLayer(open: boolean, onClose: () => void, canClose = true): void {
  const latest = useRef({ onClose, canClose });
  latest.current = { onClose, canClose };
  useEffect(() => {
    if (!open) return;
    return stack().add({ close: () => latest.current.onClose(), canClose: () => latest.current.canClose });
  }, [open]);
}
