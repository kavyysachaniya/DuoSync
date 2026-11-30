// Remembers that a visitor arrived through "I have a code", so setup can open on the invite-code choice.
// Kept in localStorage so it survives an email verification link. The key avoids the `duosync_` prefix that is
// wiped when a different account signs in.
const KEY = 'ds_join_intent';

export function setJoinIntent(on: boolean): void {
  try {
    if (on) localStorage.setItem(KEY, '1');
    else localStorage.removeItem(KEY);
  } catch {
    /* storage unavailable: setup simply starts on the default choice */
  }
}

export function hasJoinIntent(): boolean {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}
