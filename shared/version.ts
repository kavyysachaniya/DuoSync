// Release numbering: patch 0–9, then the next minor. 4.0.0 is reserved for the Dates section.

export const LAST_BEFORE_DATES = '3.9.9';

/** The version that follows `current`. Throws once the 3.x series is used up. */
export function nextVersion(current: string): string {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(current);
  if (!match) throw new Error(`"${current}" is not a MAJOR.MINOR.PATCH version.`);
  const [major, minor, patch] = match.slice(1).map(Number);
  if (major !== 3 || minor > 9 || patch > 9) throw new Error(`"${current}" is outside the 3.0.0–${LAST_BEFORE_DATES} series.`);
  if (current === LAST_BEFORE_DATES) {
    throw new Error('3.9.9 is the last 3.x release. 4.0.0 is reserved for the Dates section and is set by hand when it ships.');
  }
  return patch < 9 ? `${major}.${minor}.${patch + 1}` : `${major}.${minor + 1}.0`;
}
