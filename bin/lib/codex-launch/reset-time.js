"use strict";
// Reads the recovery time codex prints with a usage limit: parseResetAt(text, now) -> Date | null.
// codex prints local time, as "try again at 3:04 PM" within a day and "try again at Dec 14th, 2099 3:04 PM" beyond it.
// null means unknown: no time, an impossible one, or one that has already passed.

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const RESET = /try again at (?:([A-Za-z]{3}) (\d{1,2})(?:st|nd|rd|th), (\d{4}) )?(\d{1,2}):(\d{2}) ([AP]M)\b/i;
// A time this recently passed is a limit that just ended, not tomorrow's occurrence.
const JUST_PASSED_MS = 5 * 60 * 1000;

function datedTime(monthName, day, year, hour, minute, now) {
  const month = MONTHS.indexOf(monthName.toLowerCase());
  if (month === -1) return null;
  const t = new Date(year, month, day, hour, minute);
  const exact = t.getFullYear() === year && t.getMonth() === month && t.getDate() === day
    && t.getHours() === hour && t.getMinutes() === minute;
  return exact && t > now ? t : null;
}

function nextOccurrence(hour, minute, now) {
  // The day argument moves the date, so a day of 23 or 25 hours keeps the clock time.
  const onDay = (offset) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset, hour, minute);
  const justPassed = [onDay(-1), onDay(0)].some((t) => now - t >= 0 && now - t <= JUST_PASSED_MS);
  if (justPassed) return null;
  return onDay(0) > now ? onDay(0) : onDay(1);
}

function parseResetAt(text, now) {
  const m = RESET.exec(text);
  if (!m) return null;
  const [, monthName, day, year, hour12, minuteText, half] = m;
  const minute = Number(minuteText);
  if (Number(hour12) < 1 || Number(hour12) > 12 || minute > 59) return null;
  const hour = (Number(hour12) % 12) + (half.toUpperCase() === "PM" ? 12 : 0);
  if (monthName) return datedTime(monthName, Number(day), Number(year), hour, minute, now);
  return nextOccurrence(hour, minute, now);
}

module.exports = { parseResetAt };
