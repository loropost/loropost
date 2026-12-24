import { Temporal } from "@js-temporal/polyfill";

export type Cadence = {
  timezone: string;
  days: number[];
  times: string[];
  everyWeeks?: number;
  // Weeks are counted from the Monday of this local date.
  anchor?: string;
  until?: string | null;
};
export const localDate = (at: Date, timezone: string) =>
  Temporal.Instant.fromEpochMilliseconds(at.getTime()).toZonedDateTimeISO(timezone).toPlainDate();
const monday = (date: Temporal.PlainDate) => date.subtract({ days: date.dayOfWeek - 1 });
// Local wall-clock slots after an instant. A time skipped by daylight saving moves forward an hour,
// and two local times that become the same instant count once.
export function* slots(cadence: Cadence, after: Date, horizonDays = 400) {
  let from = Temporal.Instant.fromEpochMilliseconds(after.getTime());
  const today = localDate(after, cadence.timezone);
  const start = monday(cadence.anchor ? Temporal.PlainDate.from(cadence.anchor) : today);
  const last = cadence.until ? Temporal.PlainDate.from(cadence.until) : undefined;
  const times = [...cadence.times].sort();
  for (let offset = 0; offset <= horizonDays; offset++) {
    const day = today.add({ days: offset });
    if (last && Temporal.PlainDate.compare(day, last) > 0) return;
    if (cadence.anchor && Temporal.PlainDate.compare(day, cadence.anchor) < 0) continue;
    if (!cadence.days.includes(day.dayOfWeek)) continue;
    const week = Math.round(monday(day).since(start, { largestUnit: "day" }).days / 7);
    if (week % (cadence.everyWeeks ?? 1)) continue;
    for (const time of times) {
      const instant = day
        .toPlainDateTime(Temporal.PlainTime.from(time))
        .toZonedDateTime(cadence.timezone)
        .toInstant();
      if (Temporal.Instant.compare(instant, from) <= 0) continue;
      from = instant;
      yield new Date(instant.epochMilliseconds);
    }
  }
}
