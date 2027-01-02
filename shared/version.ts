// Release numbering: patch 0–9, then the next minor. 4.0.0 launched Dates; 5.0.0 launched Questions & Connection.

export const LAST_BEFORE_DATES = '3.9.9';
export const LAST_BEFORE_QUESTIONS = '4.9.9';

/** The version that follows `current` across the 3.x–5.x release series. */
export function nextVersion(current: string): string {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(current);
  if (!match) throw new Error(`"${current}" is not a MAJOR.MINOR.PATCH version.`);
  const [major, minor, patch] = match.slice(1).map(Number);
  if ((major !== 3 && major !== 4 && major !== 5) || minor > 9 || patch > 9) {
    throw new Error(`"${current}" is outside the 3.0.0–5.9.9 series.`);
  }
  if (current === LAST_BEFORE_DATES) return '4.0.0';
  if (current === LAST_BEFORE_QUESTIONS) return '5.0.0';
  if (current === '5.9.9') {
    throw new Error('5.9.9 is the end of the 5.x series.');
  }
  return patch < 9 ? `${major}.${minor}.${patch + 1}` : `${major}.${minor + 1}.0`;
}
