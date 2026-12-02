// Wall-clock helpers. Times are kept as local "YYYY-MM-DD" / "HH:MM" strings in the
// household's time zone; wallMs turns them into comparable numbers (not real UTC).

export function localParts(date, timeZone) {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });
  const p = Object.fromEntries(f.formatToParts(date).map((x) => [x.type, x.value]));
  const d = `${p.year}-${p.month}-${p.day}`;
  const t = `${p.hour}:${p.minute}`;
  return { date: d, time: t, ms: wallMs(d, t) };
}

export const wallMs = (d, t) => Date.parse(`${d}T${t.slice(0, 5)}:00Z`);

export const addDays = (d, n) =>
  new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

export const weekday = (d) => new Date(`${d}T00:00:00Z`).getUTCDay();

export function fmtTime(t) {
  const [h, m] = t.split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

export function fmtDate(d) {
  return new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', {
    weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC',
  });
}

// Is this medication scheduled on date d?
export function medOnDate(med, d) {
  if (med.start_date && d < med.start_date) return false;
  if (med.end_date && d > med.end_date) return false;
  // Breaks: a one-time break between two dates, and the off days of a repeating cycle counted from day 1.
  if (med.break_from && med.break_to && d >= med.break_from && d <= med.break_to) return false;
  const on = Number(med.cycle_on) || 0, off = Number(med.cycle_off) || 0;
  if (on > 0 && off > 0 && med.cycle_start) {
    const n = Math.round((Date.parse(d) - Date.parse(med.cycle_start)) / 864e5);
    if ((((n % (on + off)) + on + off) % (on + off)) >= on) return false;
  }
  // Every N days, counted from the start date (e.g. every other day).
  const every = Number(med.interval_days) || 0;
  if (every > 1 && med.start_date && Math.round((Date.parse(d) - Date.parse(med.start_date)) / 864e5) % every !== 0) return false;
  const days = typeof med.days === 'string' ? JSON.parse(med.days) : med.days;
  return !days.length || days.includes(weekday(d));
}

// Chemo days are appointments whose title says chemo, treatment or infusion.
export const isChemoAppt = (a) => /chemo|treatment|infusion/i.test(a.title || '');

// The dose times for a medicine on date d. Medicines set to "before chemo" take their times from that
// day's chemo appointments (e.g. 60 minutes before a 12:30 appointment = 11:30); the rest use their schedule.
export function doseTimes(med, d, appts) {
  const times = typeof med.times === 'string' ? JSON.parse(med.times) : med.times;
  if (med.chemo_before == null) return medOnDate(med, d) ? times : [];
  if (!medOnDate({ ...med, days: [], interval_days: 0 }, d)) return [];
  return appts.filter((a) => a.at.slice(0, 10) === d && isChemoAppt(a)).map((a) => {
    const [hh, mm] = a.at.slice(11, 16).split(':').map(Number);
    const m = Math.max(0, hh * 60 + mm - Number(med.chemo_before));
    return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  }).sort();
}
