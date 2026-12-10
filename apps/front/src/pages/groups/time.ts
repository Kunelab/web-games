/**
 * An activity's times, between the API and the people reading them.
 *
 * The API keeps instants in UTC; everything here is the browser's own zone,
 * which is the zone of whoever is reading. A `datetime-local` input speaks
 * `YYYY-MM-DDTHH:mm` with no zone at all, so these are the two crossings.
 */

const pad = (value: number) => String(value).padStart(2, '0');

/** An instant as a `datetime-local` input's value, in the browser's zone. */
export function toLocalInput(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** A `datetime-local` value as an instant, or null for an empty or broken one. */
export function fromLocalInput(value: string): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** The next whole hour from `now`, at least an hour off: where a new activity starts. */
export function nextEvening(now: Date): { starts: string; ends: string } {
  const starts = new Date(now);
  starts.setHours(19, 0, 0, 0);
  if (starts.getTime() - now.getTime() < 60 * 60 * 1000) starts.setDate(starts.getDate() + 1);
  const ends = new Date(starts);
  ends.setHours(starts.getHours() + 3);
  return { starts: toLocalInput(starts.toISOString()), ends: toLocalInput(ends.toISOString()) };
}

/** Moves an end along with its start, so a moved start keeps the same length. */
export function shiftEnd(oldStart: string, newStart: string, end: string): string {
  const before = Date.parse(oldStart);
  const after = Date.parse(newStart);
  const until = Date.parse(end);
  if (![before, after, until].every(Number.isFinite)) return end;
  return toLocalInput(new Date(until + (after - before)).toISOString());
}

/** The calendar day an instant falls on, in the browser's zone: `2026-12-13`. */
export function dayKey(iso: string): string {
  return toLocalInput(iso).slice(0, 10);
}

/** Today or tomorrow, for an instant that falls on one of them; null otherwise. */
export function relativeDay(iso: string, now: Date): 'today' | 'tomorrow' | null {
  const key = dayKey(iso);
  if (key === dayKey(now.toISOString())) return 'today';
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  return key === dayKey(tomorrow.toISOString()) ? 'tomorrow' : null;
}

/** The day written out: "Sunday 13 December". */
export function longDay(iso: string, locale: string): string {
  return new Date(iso).toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' });
}

/**
 * "Sun 13 Dec · 19:00–22:00", or both days when it runs past midnight into
 * a later morning: "Sat 12 Dec 22:00 → Sun 13 Dec 10:00". A night that ends
 * before dawn reads as one evening, which is how anybody would say it.
 */
export function whenText(startsAt: string, endsAt: string, locale: string, withDay = true): string {
  const starts = new Date(startsAt);
  const ends = new Date(endsAt);
  const day = (date: Date) => date.toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short' });
  const time = (date: Date) => date.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  const hours = (ends.getTime() - starts.getTime()) / (60 * 60 * 1000);
  const sameEvening = dayKey(startsAt) === dayKey(endsAt) || (hours <= 12 && ends.getHours() < 6);
  if (sameEvening) return `${withDay ? `${day(starts)} · ` : ''}${time(starts)}–${time(ends)}`;
  return `${day(starts)} ${time(starts)} → ${day(ends)} ${time(ends)}`;
}

/** When something starts, short: "Sun 13 Dec 19:00". */
export function startText(iso: string, locale: string): string {
  const date = new Date(iso);
  return `${date.toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short' })} ${date.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}`;
}

/** Whether an activity is under way at `now`. */
export function isHappening(startsAt: string, endsAt: string, now: Date): boolean {
  const at = now.getTime();
  return Date.parse(startsAt) <= at && at < Date.parse(endsAt);
}
