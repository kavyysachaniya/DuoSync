// The times offered for "Remind me again", in the phone's own time.

export interface ReminderChoice {
  id: 'hour' | 'evening' | 'tomorrow';
  label: string;
  at: Date;
}

export function reminderChoices(now: Date = new Date()): ReminderChoice[] {
  const on = (daysAhead: number, hour: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + daysAhead, hour, 0, 0, 0);
  const choices: ReminderChoice[] = [{ id: 'hour', label: 'In 1 hour', at: new Date(now.getTime() + 60 * 60_000) }];
  // "This evening" only while it is still more than an hour away.
  if (now.getTime() < on(0, 18).getTime()) choices.push({ id: 'evening', label: 'This evening', at: on(0, 19) });
  choices.push({ id: 'tomorrow', label: 'Tomorrow morning', at: on(1, 9) });
  return choices;
}
