import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createBackStack } from '../src/design/backStack.ts';

/** A small stand-in for browser history: entries, an index, and asynchronous popstate. */
function browser(initial: unknown = null) {
  const entries: unknown[] = ['outside the app', initial];
  let index = 1;
  let pop = () => {};
  const jobs: (() => void)[] = [];
  const timers: { at: number; fn: () => void }[] = [];
  let now = 0;
  const history = {
    get state() {
      return entries[index] as any;
    },
    pushState(state: unknown) {
      entries.splice(index + 1);
      entries.push(state);
      index += 1;
    },
    replaceState(state: unknown) {
      entries[index] = state;
    },
    go(delta = 0) {
      jobs.push(() => {
        index = Math.max(0, Math.min(entries.length - 1, index + delta));
        pop();
      });
    },
  };
  const stack = createBackStack({
    history,
    onPop: (listener) => (pop = listener),
    soon: (fn) => jobs.push(fn),
    later: (fn, ms) => timers.push({ at: now + ms, fn }),
  });
  const run = () => {
    while (jobs.length) jobs.shift()!();
  };
  /** Lets every pending task and timer happen. */
  const settle = () => {
    run();
    while (timers.length) {
      timers.sort((a, b) => a.at - b.at);
      const next = timers.shift()!;
      now = next.at;
      next.fn();
      run();
    }
  };
  const back = () => {
    history.go(-1);
    run();
  };
  /** Opens a layer that really goes away when Back asks it to. */
  const open = (log: string[], name: string, canClose = () => true) => {
    let remove = () => {};
    remove = stack.add({
      close: () => {
        log.push(name);
        remove();
      },
      canClose,
    });
    run();
    return () => {
      remove();
      run();
    };
  };
  return { stack, open, back, run, settle, position: () => index };
}

describe('back button layers', () => {
  it('Back closes the open sheet and stays in the app', () => {
    const b = browser();
    const closed: string[] = [];
    b.open(closed, 'product');
    assert.equal(b.position(), 2);
    b.back();
    b.settle();
    assert.deepEqual(closed, ['product']);
    assert.equal(b.position(), 1, 'back on the app itself, not outside it');
  });

  it('stacked layers close one per press, top first', () => {
    const b = browser();
    const closed: string[] = [];
    b.open(closed, 'product');
    b.open(closed, 'add bottles');
    b.back();
    b.settle();
    assert.deepEqual(closed, ['add bottles']);
    b.back();
    b.settle();
    assert.deepEqual(closed, ['add bottles', 'product']);
    assert.equal(b.position(), 1);
  });

  it('closing with the on-screen button leaves no extra Back step behind', () => {
    const b = browser();
    const closed: string[] = [];
    const close = b.open(closed, 'product');
    close();
    b.settle();
    assert.equal(b.position(), 1);
    assert.deepEqual(closed, []);
  });

  it('swapping one sheet for another keeps a single history entry', () => {
    const b = browser();
    const closed: string[] = [];
    const removeDetail = b.stack.add({ close: () => {}, canClose: () => true });
    b.run();
    // Same render: the detail sheet goes away and the edit form appears.
    removeDetail();
    let removeForm = () => {};
    removeForm = b.stack.add({ close: () => (closed.push('form'), removeForm()), canClose: () => true });
    b.settle();
    assert.equal(b.position(), 2);
    b.back();
    b.settle();
    assert.deepEqual(closed, ['form']);
    assert.equal(b.position(), 1);
  });

  it('a layer that is busy stays open and Back still does not leave the app', () => {
    const b = browser();
    const closed: string[] = [];
    let busy = true;
    b.open(closed, 'saving', () => !busy);
    b.back();
    b.settle();
    assert.deepEqual(closed, []);
    assert.equal(b.position(), 2, 'its entry is restored');
    busy = false;
    b.back();
    b.settle();
    assert.deepEqual(closed, ['saving']);
    assert.equal(b.position(), 1);
  });

  it('a layer that ignores Back gets its entry back', () => {
    const b = browser();
    let asked = 0;
    b.stack.add({ close: () => asked++, canClose: () => true });
    b.run();
    b.back();
    b.settle();
    assert.equal(asked, 1);
    assert.equal(b.position(), 2);
  });

  it('forgets a layer entry that survived a reload', () => {
    const b = browser({ duoLayer: 2 });
    const closed: string[] = [];
    b.open(closed, 'product');
    b.back();
    b.settle();
    assert.deepEqual(closed, ['product']);
  });
});
