import { Temporal } from "@js-temporal/polyfill";
export function validZone(timezone: string) {
  try {
    return (
      /^(?:UTC|[A-Za-z][A-Za-z_+-]*\/[A-Za-z0-9_+/-]+)$/.test(timezone) &&
      !!new Intl.DateTimeFormat("en", { timeZone: timezone })
    );
  } catch {
    return false;
  }
}
export function resolveLocal(value: string, timezone: string, choice?: "earlier" | "later") {
  if (!validZone(timezone)) throw new Error("invalid_timezone");
  const local = Temporal.PlainDateTime.from(value);
  const earlier = local.toZonedDateTime(timezone, { disambiguation: "earlier" });
  const later = local.toZonedDateTime(timezone, { disambiguation: "later" });
  if (!earlier.toPlainDateTime().equals(local) || !later.toPlainDateTime().equals(local))
    throw new Error("nonexistent_time");
  if (!earlier.equals(later) && !choice) throw new Error("ambiguous_time");
  return (choice === "later" ? later : earlier).toInstant().toString();
}
export function localTime(instant: string | Date, timezone: string) {
  return Temporal.Instant.from(new Date(instant).toISOString())
    .toZonedDateTimeISO(timezone)
    .toPlainDateTime()
    .toString({ smallestUnit: "minute" });
}
