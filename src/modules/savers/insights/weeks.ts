const DAY_MS = 86_400_000;

/** The Mondays (YYYY-MM-DD) of the weeks that touch the period, both days included. */
export function weeksOf(from: string, to: string): string[] {
  const start = Date.parse(`${from}T00:00:00Z`);
  const monday = start - ((new Date(start).getUTCDay() + 6) % 7) * DAY_MS;
  const out: string[] = [];
  for (let d = monday; d <= Date.parse(`${to}T00:00:00Z`); d += 7 * DAY_MS) out.push(new Date(d).toISOString().slice(0, 10));
  return out;
}
