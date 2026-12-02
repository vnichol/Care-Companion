// Care Companion: medications, appointments and notes shared between two people.

import { lookupMedInfo, editDistance, medSearchNames } from './medinfo.js';

// ---------- small helpers ----------

const $ = (sel) => document.querySelector(sel);

function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid != null && kid !== false) el.append(kid instanceof Node ? kid : String(kid));
  }
  return el;
}

const ICONS = {
  today: '<path d="M4 7h16M7 3v4m10-4v4M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Zm4 9 2 2 4-4"/>',
  meds: '<path d="m10.5 20.5-7-7a4.95 4.95 0 0 1 7-7l7 7a4.95 4.95 0 0 1-7 7ZM7 10l7 7"/>',
  appts: '<path d="M12 21s-7-5.6-7-11a7 7 0 0 1 14 0c0 5.4-7 11-7 11Zm0-8.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z"/>',
  notes: '<path d="M5 4h10l4 4v12H5V4Zm10 0v4h4M8 12h8M8 16h5"/>',
  report: '<path d="M4 20V11m5.3 9V5m5.4 15v-6m5.3 6V8M3 20h18"/>',
  settings: '<path d="M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z"/>',
};
function icon(name) {
  const span = h('span', { class: 'icon', 'aria-hidden': 'true' });
  span.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</svg>`;
  return span;
}

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* private mode */ } },
};

// ---------- sounds ----------
// Small sounds made in the browser (no files): a bubble for water that rises as the glass fills, a chime for exercise,
// a little tune at a daily goal, a silly toot for bowel movements, and a soft click for other logs. Medicines never make a sound. On/off per device in Settings.
const soundsOn = () => store.get('sounds') !== 'off';
let audio = null;
function audioCtx() {
  if (!soundsOn()) return null;
  try {
    // "Ambient" follows the phone's silent switch and doesn't stop music that's playing.
    if (navigator.audioSession) navigator.audioSession.type = 'ambient';
    audio ||= new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state === 'suspended') audio.resume();
    return audio;
  } catch { return null; }
}
// Phones only allow sound after a tap, so wake the audio on the first tap.
document.addEventListener('pointerdown', () => { if (soundsOn() && (!audio || audio.state !== 'running')) audioCtx(); }, { passive: true });
function tone(freq, { at = 0, len = 0.15, type = 'sine', vol = 0.18, to = null } = {}) {
  const ctx = audioCtx();
  if (!ctx) return;
  const t = ctx.currentTime + at;
  const osc = ctx.createOscillator(), gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  if (to) osc.frequency.exponentialRampToValueAtTime(to, t + len * 0.8);
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(vol, t + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + len);
  osc.connect(gain).connect(ctx.destination);
  osc.start(t);
  osc.stop(t + len + 0.02);
}
// A cartoon toot, made in the browser: a buzzy low note that wobbles and flutters, plus a little breathy noise.
// len in seconds, base pitch in Hz, it slides down to base * drop.
function toot({ at = 0, len = 0.5, base = 95, drop = 0.7, vol = 0.32 } = {}) {
  const ctx = audioCtx();
  if (!ctx) return;
  const t = ctx.currentTime + at, n = 64;
  const osc = ctx.createOscillator(), filt = ctx.createBiquadFilter(), gain = ctx.createGain();
  osc.type = 'sawtooth';
  // Pitch wobbles as it slides down.
  const freqs = new Float32Array(n), amps = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const p = i / (n - 1);
    freqs[i] = base * (1 - (1 - drop) * p) * (1 + 0.12 * Math.sin(p * len * 55) + 0.06 * (Math.random() - 0.5));
    // Flutter: quick on/off bursts, louder in the middle, fading out at the end.
    const shape = Math.min(1, p * 12) * (1 - p * p * 0.85);
    amps[i] = Math.max(0.0001, vol * shape * (0.55 + 0.45 * Math.abs(Math.sin(p * len * 38 + Math.random()))));
  }
  amps[n - 1] = 0.0001;
  osc.frequency.setValueCurveAtTime(freqs, t, len);
  filt.type = 'lowpass'; filt.frequency.value = 700; filt.Q.value = 6;
  gain.gain.setValueCurveAtTime(amps, t, len);
  osc.connect(filt).connect(gain).connect(ctx.destination);
  osc.start(t); osc.stop(t + len + 0.02);
  // Breathy "pfff" underneath.
  const buf = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * len), ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  const noise = ctx.createBufferSource(), bp = ctx.createBiquadFilter(), ng = ctx.createGain();
  noise.buffer = buf; bp.type = 'bandpass'; bp.frequency.value = 380; bp.Q.value = 1.2;
  ng.gain.setValueAtTime(0.0001, t); ng.gain.exponentialRampToValueAtTime(vol * 0.35, t + 0.03); ng.gain.exponentialRampToValueAtTime(0.0001, t + len);
  noise.connect(bp).connect(ng).connect(ctx.destination);
  noise.start(t); noise.stop(t + len + 0.02);
}
// A "plop" into water: a quick falling drop, then a small bubble.
const plop = (at = 0) => { tone(700, { at, to: 140, len: 0.12, vol: 0.28 }); tone(380, { at: at + 0.09, to: 900, len: 0.08, vol: 0.12 }); };
const sfx = {
  // Bowel movements, for a laugh: bigger is sillier. Small = plop, medium = toot + plop,
  // large = a long rumbling one, a squeaky finish, a big splash and a "ta-da".
  bowel: (amount) => {
    if (amount === 'large') {
      toot({ len: 1.3, base: 82, drop: 0.6, vol: 0.36 });
      toot({ at: 1.3, len: 0.22, base: 190, drop: 0.8, vol: 0.22 });
      plop(1.6); tone(500, { at: 1.66, to: 110, len: 0.2, vol: 0.25 });
      [392, 523].forEach((f, i) => tone(f, { at: 2.0 + i * 0.14, type: 'triangle', len: i ? 0.45 : 0.14, vol: 0.14 }));
    } else if (amount === 'medium') {
      toot({ len: 0.5, base: 110, drop: 0.7 });
      plop(0.55);
    } else plop();
  },
  // Two bubbles; higher the closer to the goal (0 to 1).
  water: (p = 0.5) => { const f = 260 + 420 * Math.min(1, p); tone(f, { to: f * 2.3, len: 0.14 }); tone(f * 1.25, { at: 0.09, to: f * 2.8, len: 0.11, vol: 0.12 }); },
  chime: () => { tone(784, { type: 'triangle', len: 0.18, vol: 0.14 }); tone(1047, { at: 0.1, type: 'triangle', len: 0.28, vol: 0.14 }); },
  goal: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, { at: 0.28 + i * 0.11, type: 'triangle', len: i === 3 ? 0.5 : 0.16, vol: 0.15 })),
  tick: () => tone(1320, { len: 0.06, vol: 0.07 }),
};
// Which sound a save makes. Medicines, settings and deletions stay silent; so do warning signs.
function soundFor(path, opts, before) {
  if (!soundsOn() || opts?.method !== 'POST') return;
  const today = localNow().date;
  if (path === 'water') {
    const goal = S.state.waterGoal || 0, now = waterTotal(today);
    sfx.water(goal ? now / goal : 0.5);
    if (goal && before < goal && now >= goal) { sfx.goal(); toast('🎉 Water goal reached for today!'); }
  } else if (path === 'exercise') {
    const goal = S.state.exerciseGoal || 0, now = exerciseTotal(today);
    sfx.chime();
    if (goal && before < goal && now >= goal) { sfx.goal(); toast('🎉 Exercise goal reached for today!'); }
  } else if (path === 'bowel') {
    // Blood or black stool is a warning sign: no silly sound then.
    if (!opts.body?.blood && !opts.body?.black) sfx.bowel(opts.body?.amount);
  } else if (['pain', 'episodes', 'vitals', 'weight', 'journal'].includes(path) || (path === 'checkin' && !opts.body?.flags?.length)) {
    sfx.tick();
  }
}

let toastTimer;
function toast(msg, isError = false) {
  const el = $('#toast');
  el.textContent = msg;
  el.className = `show${isError ? ' error' : ''}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.className = ''; }, isError ? 5000 : 2500);
}

// ---------- time (in the household's time zone) ----------

const deviceTz = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const tz = () => S.state?.timezone || deviceTz();
const wallMs = (d, t) => Date.parse(`${d}T${t.slice(0, 5)}:00Z`);
const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const weekday = (d) => new Date(`${d}T00:00:00Z`).getUTCDay();
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function localNow() {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone: tz(), year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  });
  const p = Object.fromEntries(f.formatToParts(new Date()).map((x) => [x.type, x.value]));
  const date = `${p.year}-${p.month}-${p.day}`;
  return { date, time: `${p.hour}:${p.minute}`, seconds: `${p.hour}:${p.minute}:${p.second}`, ms: wallMs(date, `${p.hour}:${p.minute}`), hour: Number(p.hour) };
}

function fmtTime(t) {
  const [hh, mm] = t.split(':').map(Number);
  return `${hh % 12 || 12}:${String(mm).padStart(2, '0')} ${hh < 12 ? 'AM' : 'PM'}`;
}
const fmtDate = (d, opts = { weekday: 'long', month: 'long', day: 'numeric' }) =>
  new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { ...opts, timeZone: 'UTC' });
const fmtStamp = (iso) => new Date(iso).toLocaleTimeString('en-US', { timeZone: tz(), hour: 'numeric', minute: '2-digit' });

function medOnDate(med, d) {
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
  return !med.days.length || med.days.includes(weekday(d));
}

// Chemo days come from appointments whose title says chemo, treatment or infusion.
const isChemoAppt = (a) => /chemo|treatment|infusion/i.test(a.title || '');
const chemoApptsOn = (d) => (S.state.appts || []).filter((a) => a.at.slice(0, 10) === d && isChemoAppt(a)).sort((a, b) => a.at.localeCompare(b.at));
// Dose times on date d (same rule as the server): "before chemo" medicines follow that day's chemo appointments.
function doseTimes(med, d) {
  if (med.chemo_before == null) return medOnDate(med, d) ? med.times : [];
  if (!medOnDate({ ...med, days: [], interval_days: 0 }, d)) return [];
  return chemoApptsOn(d).map((a) => {
    const [hh, mm] = a.at.slice(11, 16).split(':').map(Number);
    const m = Math.max(0, hh * 60 + mm - Number(med.chemo_before));
    return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  }).sort();
}
const beforeText = (n) => (n === 0 ? 'at the start of chemo' : `${n % 60 === 0 ? `${n / 60} hour${n === 60 ? '' : 's'}` : `${n} min`} before chemo`);

// Where a day falls in a repeating treatment cycle: day 12 of 28, or a break day and when it restarts.
function cycleDay(med, d) {
  const on = Number(med.cycle_on) || 0, off = Number(med.cycle_off) || 0;
  if (!(on > 0 && off > 0 && med.cycle_start)) return null;
  const len = on + off;
  const pos = (((Math.round((Date.parse(d) - Date.parse(med.cycle_start)) / 864e5)) % len) + len) % len;
  return { day: pos + 1, len, onBreak: pos >= on, backOn: addDays(d, len - pos) };
}
// If the medicine is on a break that day: the day it restarts.
function breakOn(med, d) {
  if (med.break_from && med.break_to && d >= med.break_from && d <= med.break_to) return addDays(med.break_to, 1);
  const c = cycleDay(med, d);
  return c?.onBreak ? c.backOn : null;
}
// The next day it's actually taken after a break (weekdays and "every … days" still apply), or null if none.
function nextDoseDay(med, d) {
  for (let i = 1; i <= 400; i++) {
    const day = addDays(d, i);
    if (med.end_date && day > med.end_date) return null;
    if (doseTimes(med, day).length) return day;
  }
  return null;
}
const backText = (med, d) => {
  const next = nextDoseDay(med, d);
  return next ? `back on ${fmtDate(next, { weekday: 'short', month: 'short', day: 'numeric' })}` : 'no more doses scheduled';
};

// "3 weeks on, 1 week off"
const spanText = (n) => (n % 7 === 0 ? `${n / 7} week${n === 7 ? '' : 's'}` : `${n} day${n === 1 ? '' : 's'}`);
const cycleText = (on, off) => `${spanText(on)} on, ${spanText(off)} off`;

function breakTexts(med) {
  const out = [];
  if (Number(med.cycle_on) > 0 && Number(med.cycle_off) > 0 && med.cycle_start) out.push(cycleText(Number(med.cycle_on), Number(med.cycle_off)));
  if (med.break_to && med.break_to >= localNow().date) out.push(`break ${shortDate(med.break_from)} to ${shortDate(med.break_to)}`);
  return out;
}

// Pharmacy blister-pack slot codes.
const PACK_NAMES = { BK: 'Breakfast', LU: 'Lunch', SP: 'Supper', BD: 'Bedtime', HS: 'Bedtime' };
const packName = (code) => PACK_NAMES[code] || code;
const slotOf = (med, t) => (med.slots || [])[med.times.indexOf(t)] || '';
// Premeds: taken shortly before chemo ("premed" in the name, or "before chemo/treatment" in the instructions).
const isPremed = (m) => m.kind !== 'clinic' && (m.chemo_before != null || /pre-?med|(before|prior to) (the )?(chemo|treatment|infusion)/i.test(`${m.name} ${m.instructions || ''}`));
// Deleted from the Meds list but kept (with its logged doses) for the history and report.
const isRemoved = (m) => m.status === 'removed';
const inPack = (m) => m.active && !m.as_needed && (m.slots || []).some(Boolean);
const byName = (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });

// ---------- how to take each medicine ----------
// Simple rules from the label (with food, empty stomach, swallow whole…), shown on Today and in Meds.
const TAKE_RULES = [
  ['with_food', '🍽️', 'With food', 'Take with food or a meal.'],
  ['empty_stomach', '⏳', 'Empty stomach', 'Take on an empty stomach: 1 hour before or 2 hours after eating.'],
  ['before_breakfast', '🌅', 'Before breakfast', 'Take 30 minutes before breakfast.'],
  ['before_meals', '⏱️', 'Before meals', 'Take 30 minutes before meals.'],
  ['no_dairy', '🥛', 'Apart from calcium & dairy', 'Not with milk, yogurt, calcium, Tums, antacids or iron: take it 2 hours before or 6 hours after them.'],
  ['swallow_whole', '💊', 'Swallow whole', 'Swallow whole. Don’t crush, chew, split or open it.'],
  ['dissolve', '👅', 'Dissolve in mouth', 'Let it dissolve on or under the tongue.'],
  ['water', '💧', 'Extra water', 'Take with a full glass of water and drink plenty of fluids through the day.'],
  ['mix_liquid', '🥤', 'Mix in liquid', 'Mix in a glass (about 250 mL) of water or juice.'],
  ['same_time', '⏰', 'Same time daily', 'Take at the same time each day.'],
  ['bedtime', '🌙', 'At bedtime', 'Take at bedtime.'],
  ['no_grapefruit', '🍊', 'No grapefruit', 'Avoid grapefruit and grapefruit juice.'],
  ['no_alcohol', '🍷', 'No alcohol', 'Don’t drink alcohol with it.'],
  ['drowsy', '😴', 'May cause drowsiness', 'Can cause drowsiness or dizziness: take care getting up.'],
];
const ruleOf = (code) => TAKE_RULES.find(([c]) => c === code);
const rulesOf = (m) => {
  if (!m?.take_rules) return [];
  try { return (typeof m.take_rules === 'string' ? JSON.parse(m.take_rules) : m.take_rules).filter(ruleOf); } catch { return []; }
};
// Small chips under a dose: "🍽️ With food · 🥛 Apart from calcium & dairy".
function ruleChips(m) {
  const codes = rulesOf(m).filter((c) => c !== 'bedtime' && c !== 'same_time');
  return codes.length ? h('div', { class: 'rule-chips' }, codes.map((c) => { const [, icon, short, long] = ruleOf(c); return h('span', { class: 'rule-chip', title: long }, `${icon} ${short}`); })) : null;
}

// Common label rules, offered as a suggestion when a medicine is added (always check with the pharmacist).
const RULE_HINTS = [
  [/cipro|levoflox|moxiflox|doxycyc|tetracyc/i, ['no_dairy', 'water']],
  [/lansopraz|prevacid|omepraz|pantopraz|esomepraz|rabepraz/i, ['before_breakfast']],
  [/naloxegol|movantik/i, ['empty_stomach', 'no_grapefruit']],
  [/metoclopram/i, ['before_meals', 'drowsy']],
  [/calcium carbonate|tums/i, ['with_food']],
  [/dexameth|prednis/i, ['with_food']],
  [/lenalidom|revlimid|pomalid|thalidom/i, ['swallow_whole', 'same_time']],
  [/contin|\bcr\b|\ber\b|extended|oxycontin|\bec\b|enteric/i, ['swallow_whole']],
  [/sulfameth|septra|bactrim|valacyc|acyclov/i, ['water']],
  [/polyethylene|peg ?3350|restoralax|miralax/i, ['mix_liquid']],
  [/lorazep|ativan/i, ['dissolve', 'drowsy', 'no_alcohol']],
  [/oxycod|hydromorph|morphine|codeine|tramad/i, ['no_alcohol', 'drowsy']],
  [/mirtazap/i, ['bedtime', 'drowsy']],
  [/sennos|senokot/i, ['bedtime']],
  [/levothyrox|synthroid/i, ['empty_stomach', 'no_dairy', 'same_time']],
];
const suggestRules = (text) => [...new Set(RULE_HINTS.filter(([re]) => re.test(text)).flatMap(([, codes]) => codes))];

// Two medicines taken at the same time that shouldn't be: e.g. ciprofloxacin with calcium.
const BINDS = /calcium|tums|antacid|magnesium|alumin|iron|ferrous|zinc|multivit/i;
function ruleClashes(meds) {
  const out = [];
  for (const m of meds) {
    if (!rulesOf(m).includes('no_dairy') || m.as_needed) continue;
    for (const o of meds) {
      if (o === m || !BINDS.test(`${o.name} ${o.generic || ''}`)) continue;
      const same = (m.times || []).filter((t) => (o.times || []).some((u) => Math.abs(wallMs('2026-01-01', t) - wallMs('2026-01-01', u)) < 2 * 3600e3));
      if (same.length) out.push(`${m.name} is at ${same.map(fmtTime).join(', ')}, within 2 hours of ${o.name}. It should be taken 2 hours before or 6 hours after calcium, antacids and dairy. Ask the pharmacist about moving one of them.`);
      else if (o.as_needed) out.push(`${o.name} is taken as needed: keep it at least 2 hours before or 6 hours after ${m.name}.`);
    }
  }
  return out;
}

// Meds → How to take: every rule, with the medicines it applies to. Fits on a fridge.
function viewMedsRules() {
  const now = localNow();
  const meds = S.state.meds.filter((m) => m.active && !isRemoved(m) && m.kind !== 'clinic').sort(byName);
  const withRules = meds.filter((m) => rulesOf(m).length);
  const clashes = ruleClashes(meds);
  const when = (m) => (m.as_needed ? 'as needed' : m.chemo_before != null ? 'before chemo' : m.times.map(fmtTime).join(', '));
  return [
    h('div', { class: 'mt-title' }, h('strong', {}, 'How to take the medicines'), h('span', {}, fmtDate(now.date, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }))),
    clashes.length ? h('div', { class: 'card rule-clash' }, h('strong', {}, '⚠️ Check these times'), h('ul', {}, clashes.map((c) => h('li', {}, c)))) : null,
    withRules.length ? TAKE_RULES.map(([code, icon, short, long]) => {
      const list = withRules.filter((m) => rulesOf(m).includes(code));
      return list.length ? h('section', { class: 'card rule-group' },
        h('h3', {}, h('span', { 'aria-hidden': 'true' }, icon), ` ${short}`),
        h('p', { class: 'muted' }, long),
        h('ul', {}, list.map((m) => h('li', {}, h('strong', {}, m.name), m.dose ? ` ${m.dose}` : '', h('span', { class: 'muted' }, ` · ${when(m)}`))))) : null;
    }) : h('div', { class: 'card' }, h('p', { class: 'muted center' }, 'No rules added yet. Open a medicine in Add & change, tap Edit, and tick what applies under “How to take it”.')),
    withRules.length && withRules.length < meds.length ? h('p', { class: 'hint' }, `No special rules: ${meds.filter((m) => !rulesOf(m).length).map((m) => m.name).join(', ')}.`) : null,
    h('p', { class: 'hint' }, 'From the labels and pharmacy sheets. The pharmacist can confirm anything you’re unsure about.'),
  ];
}

// ---------- low blood pressure hold ----------
// A blood pressure medicine can say: hold the dose and call if the top number is under N together with dizziness.
const isDizzyName = (n) => /dizz|light.?head/i.test(n || '');
const dizzyOn = (day) => (S.state.checkins || []).some((c) => c.date === day && (c.symptoms.dizzy || 0) >= 1)
  || (S.state.episodes || []).some((e) => e.date === day && isDizzyName(e.name));
const lastBpOn = (day) => (S.state.vitals || []).filter((v) => v.date === day && v.systolic != null).sort(byWhen).at(-1);
const bpMeds = () => S.state.meds.filter((m) => m.active && !isRemoved(m) && m.bp_hold_below);
// The reading that means "hold" for this medicine on this day, if there is one.
function bpHold(med, day) {
  if (!med?.bp_hold_below) return null;
  const v = lastBpOn(day);
  return v && v.systolic < med.bp_hold_below && dizzyOn(day) ? v : null;
}
const bpRuleText = (med) => `Hold and call the care team if the top number is under ${med.bp_hold_below} with dizziness or lightheadedness.`;
// A line under a dose of a blood pressure medicine: check first, or hold.
function bpDoseNote(med, day) {
  if (!med?.bp_hold_below) return null;
  // A small badge that says where things stand; tap it for the rule and the Log BP button.
  const v = bpHold(med, day);
  const last = lastBpOn(day);
  const low = last && last.systolic < med.bp_hold_below;
  const [cls, badge, detail] = v
    ? ['hold', '⛔ Hold today', `BP ${v.systolic}/${v.diastolic} at ${fmtTime(v.time)} with dizziness or lightheadedness. Don’t give it. Call the care team.`]
    : low ? ['low', `⚠️ BP ${last.systolic}/${last.diastolic} low`, `Under ${med.bp_hold_below}. If there’s dizziness or lightheadedness, hold it and call the care team; if not, give it as usual.`]
    : last ? ['ok', `🩺 BP ${last.systolic}/${last.diastolic} ✓`, `Checked at ${fmtTime(last.time)}. ${bpRuleText(med)}`]
    : ['check', '🩺 Check BP first', bpRuleText(med)];
  const key = `${med.id}:${day}`;
  return h('details', { class: `bp-badge ${cls}`, open: (S.bpOpen ||= new Set()).has(key),
    ontoggle: (e) => { e.target.open ? S.bpOpen.add(key) : S.bpOpen.delete(key); }, onclick: (e) => e.stopPropagation() },
    h('summary', {}, h('span', { class: 'bp-chip' }, badge), h('span', { class: 'bp-more', 'aria-hidden': 'true' }, '›')),
    h('div', { class: 'bp-detail' }, h('span', {}, detail),
      day === localNow().date ? h('button', { type: 'button', class: 'btn small ghost', onclick: (e) => { e.stopPropagation(); openVitalsSheet(); } }, last ? 'Log BP again' : 'Log BP') : null));}
function showBpHold(day = localNow().date) {
  const hit = bpMeds().filter((m) => bpHold(m, day));
  if (!hit.length) return;
  const v = lastBpOn(day);
  const calls = (S.state.contacts || []).filter((c) => c.urgent).flatMap((c, i) => [
    c.phone ? h('a', { class: `btn ${i ? 'danger-ghost' : 'danger-fill'} block`, href: telHref(c.phone) }, `Call ${c.name}`, h('span', {}, c.phone)) : null,
    c.phone2 ? h('a', { class: 'btn danger-ghost block', href: telHref(c.phone2) }, `${c.name}: after hours`, h('span', {}, c.phone2)) : null,
  ]).filter(Boolean);
  const close = openSheet('Hold the dose and call', h('div', { class: 'form urgent' },
    h('p', { class: 'urgent-what' }, `Blood pressure ${v.systolic}/${v.diastolic} with dizziness or lightheadedness`),
    h('p', {}, h('strong', {}, `Don’t give ${hit.map((m) => m.name).join(' or ')}.`), ' Call the care team before the next dose.'),
    calls.length ? calls : h('button', { type: 'button', class: 'btn danger-fill block', onclick: () => { close(); openCircle(); } }, 'Add the care team’s phone numbers'),
    h('p', {}, h('strong', {}, 'Call 911 for fainting, chest pain, trouble breathing or sudden weakness.')),
    h('p', { class: 'hint' }, 'Phones with “Caregiver alerts” turned on get an alert about this too.')));
}
// After a reading, a check-in or a logged symptom: show the hold once a day when both are true.
function checkBpHold() {
  const day = localNow().date;
  if (!bpMeds().some((m) => bpHold(m, day))) return false;
  if ((S.bpShown ||= new Set()).has(day)) return false;
  S.bpShown.add(day);
  showBpHold(day);
  return true;
}

// A scheduled medicine or premed that can also be taken as needed (extra doses), without a second copy of it.
const isAlsoPrn = (m) => !!m?.also_prn && !m.as_needed && m.kind !== 'clinic';
function scheduleText(med) {
  const base = scheduleBase(med);
  return isAlsoPrn(med) ? `${base} · also as needed` : base;
}
function scheduleBase(med) {
  if (med.kind === 'clinic') return ['Given at the clinic', med.days.length ? med.days.map((d) => DAY_NAMES[d]).join(', ') : null, ...breakTexts(med)].filter(Boolean).join(' · ');
  if (med.as_needed) return 'As needed';
  if (med.chemo_before != null) return [`${beforeText(Number(med.chemo_before))[0].toUpperCase()}${beforeText(Number(med.chemo_before)).slice(1)}, on chemo days`, ...breakTexts(med)].join(' · ');
  const every = Number(med.interval_days) || 0;
  const days = every > 1 ? `Every ${every === 2 ? 'other day' : `${every} days`}`
    : !med.days.length ? 'Every day' : med.days.map((d) => DAY_NAMES[d]).join(', ');
  const times = med.times.map((t) => (slotOf(med, t) ? `${fmtTime(t)} (${packName(slotOf(med, t))} pack)` : fmtTime(t)));
  return [times.join(', '), days, ...breakTexts(med)].join(' · ');
}

// The day a medication was added, in the household's time zone.
const medStartDay = (m) => new Date(`${m.created_at.replace(' ', 'T')}Z`).toLocaleDateString('en-CA', { timeZone: tz() });

// A day's doses: what the current schedules say, plus anything logged at other times.
function doseSlots(day) {
  const logs = S.state.logs.filter((l) => l.date === day && l.time.length === 5);
  const slots = [];
  for (const med of S.state.meds) {
    if (med.as_needed || !med.active || day < medStartDay(med)) continue;
    const chemo = med.chemo_before != null;
    for (const t of doseTimes(med, day)) {
      // A premed already checked off that day still counts if the appointment time changed afterwards.
      const log = logs.find((l) => l.med_id === med.id && l.time === t)
        || (chemo ? logs.find((l) => l.med_id === med.id && !slots.some((x) => x.log === l)) : undefined);
      slots.push({ med, t, chemo, log });
    }
  }
  for (const log of logs) {
    const med = S.state.meds.find((m) => m.id === log.med_id);
    if (med && !med.as_needed && !slots.some((s) => s.log === log)) slots.push({ med, t: log.time, log });
  }
  return slots.sort((a, b) => a.t.localeCompare(b.t) || a.med.name.localeCompare(b.med.name));
}

// taken | skipped | missed (30+ minutes past with nothing logged) | upcoming
function slotStatus(slot, day, now) {
  if (slot.log) return slot.log.status;
  return now.ms - wallMs(day, slot.t) > 30 * 60e3 ? 'missed' : 'upcoming';
}

const needsRefill =(m) => m.active && m.pills_left != null && m.refill_at != null && m.pills_left <= m.refill_at;
const fmtCount = (n) => (Number.isInteger(n) ? n : Number(n.toFixed(1)));

// ---------- state & API ----------

const params = new URLSearchParams(location.search);
const S = {
  code: store.get('code'),
  name: store.get('name') || '',
  state: (() => { try { return JSON.parse(store.get('state') || 'null'); } catch { return null; } })(),
  tab: ['today', 'meds', 'appts', 'notes', 'report', 'settings'].includes(params.get('tab')) ? params.get('tab') : 'today',
  day: null,
  sub: null,
  noteDraft: { text: '', feeling: null },
  openPain: params.get('pain') === '1',
  openRefill: Number(params.get('refill')) || null,
  openSos: Number(params.get('sos')) || null,
  needsSetup: false,
};
const who = () => S.state?.patientName || 'the patient';

async function api(path, { method = 'GET', body, noQueue } = {}) {
  // A new entry that can't get through is kept and sent later (see "entries waiting to send").
  const canQueue = method === 'POST' && QUEUE_PATHS.has(path) && !noQueue;
  let res;
  try {
    res = await fetch(`/api/${path}`, {
      method,
      headers: { Authorization: `Bearer ${S.code}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    if (canQueue) { queueEntry(path, body); return { ok: true, queued: true }; }
    throw Object.assign(new Error("Couldn't reach the server. Check your connection."), { retry: true });
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) {
    signOut();
    throw new Error('That family code was not accepted.');
  }
  if (res.status >= 500 && canQueue) { queueEntry(path, body); return { ok: true, queued: true }; }
  if (!res.ok) throw Object.assign(new Error(data.error || 'Something went wrong.'), { retry: res.status >= 500 });
  return data;
}

// ---------- entries waiting to send ----------
// If an entry can't reach the server (no signal, Wi-Fi drop, a server hiccup), it's kept on this phone with
// the time it really happened, then sent automatically when the connection is back.
const QUEUE_PATHS = new Set(['log', 'temp', 'vitals', 'pain', 'water', 'exercise', 'episodes', 'bowel', 'weight', 'checkin', 'journal']);
const DATED = new Set(['temp', 'vitals', 'pain', 'water', 'exercise', 'bowel', 'weight', 'journal']);
const outbox = () => { try { return JSON.parse(store.get('outbox') || '[]'); } catch { return []; } };
const saveOutbox = (q) => store.set('outbox', q.length ? JSON.stringify(q) : null);
const OUT_NAMES = { log: 'medicine', temp: 'temperature', vitals: 'blood pressure', pain: 'pain rating', water: 'water', exercise: 'exercise',
  episodes: 'symptom', bowel: 'bowel movement', weight: 'weight', checkin: 'check-in', journal: 'note' };
function queueEntry(path, body) {
  const now = localNow();
  const b = { ...body };
  // Pin the date and time to now, so it's recorded when it happened, not when it finally sends.
  if (DATED.has(path)) { b.date ||= now.date; b.time ||= now.time; }
  if (path === 'checkin' && !b.id) { b.date ||= now.date; b.time ||= now.time; }
  saveOutbox([...outbox(), { qid: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, path, body: b, at: Date.now() }]);
  setTimeout(flushOutbox, 15e3);
}
let flushing = false;
async function flushOutbox() {
  if (flushing || !S.code || !outbox().length) return;
  flushing = true;
  let sent = 0;
  const problems = [];
  try {
    for (const item of outbox()) {
      const body = { ...item.body };
      // A symptom saved as "started N minutes ago": add the time it spent waiting.
      if (item.path === 'episodes') body.minutes_ago = (Number(body.minutes_ago) || 0) + Math.round((Date.now() - item.at) / 60e3);
      try {
        await api(item.path, { method: 'POST', body, noQueue: true });
        sent++;
      } catch (e) {
        if (e.retry) break; // still can't reach it: try again later
        problems.push(`${OUT_NAMES[item.path] || 'entry'} from ${fmtStamp(new Date(item.at).toISOString())}: ${e.message}`);
      }
      saveOutbox(outbox().filter((x) => x.qid !== item.qid));
    }
  } finally { flushing = false; }
  if (sent) { toast(`Sent ${sent} saved entr${sent === 1 ? 'y' : 'ies'}`); await refresh(); }
  if (problems.length) {
    openSheet('Couldn’t save', h('div', { class: 'form' },
      h('p', {}, 'These were kept on this phone while it was offline, but the server didn’t accept them. Please enter them again:'),
      h('ul', {}, problems.map((p) => h('li', {}, p)))));
  }
  if (!sent && !problems.length) render();
  if (outbox().length) setTimeout(flushOutbox, 30e3);
}
// A card on Today while entries are waiting.
function outboxCard() {
  const q = outbox();
  if (!q.length) return null;
  const kinds = [...new Set(q.map((x) => OUT_NAMES[x.path] || 'entry'))].join(', ');
  return h('div', { class: 'card outbox-card' },
    h('div', {}, h('strong', {}, `⏳ ${q.length} entr${q.length === 1 ? 'y' : 'ies'} waiting to send`),
      h('span', {}, `${kinds}. Saved on this phone; Care sends ${q.length === 1 ? 'it' : 'them'} automatically when the connection is back.`)),
    h('button', { type: 'button', class: 'btn small ghost', onclick: () => flushOutbox() }, 'Try now'));
}
window.addEventListener('online', () => flushOutbox());
const QUEUED_MSG = 'No connection right now. Saved on this phone; Care will send it automatically.';

async function refresh({ quiet = true } = {}) {
  if (!S.code) return false;
  let ok = true;
  try {
    S.state = await api('state');
    store.set('state', JSON.stringify(S.state));
    if (!S.state.timezone) {
      await api('settings', { method: 'POST', body: { timezone: deviceTz() } });
      S.state.timezone = deviceTz();
    }
  } catch (e) {
    ok = false;
    if (!quiet) toast(e.message, true);
  }
  render();
  // Opened from a "rate your pain" notification: go straight to the rating.
  if (S.openPain && S.state?.pain) {
    S.openPain = false;
    history.replaceState(null, '', '/');
    openPainSheet();
  }
  // Opened from a refill reminder: go straight to updating that medicine's count.
  const refillMed = S.openRefill && S.state?.meds?.find((m) => m.id === S.openRefill);
  if (refillMed) {
    S.openRefill = null;
    history.replaceState(null, '', '/');
    openRefillSheet(refillMed);
  }
  // Opened from an SOS alert: show it, with "I'm on it".
  if (S.openSos && S.state?.meds) {
    const id = S.openSos;
    S.openSos = null;
    history.replaceState(null, '', '/');
    openSosAlert(id);
  }
  return ok;
}

async function mutate(path, opts, okMsg) {
  const before = path === 'water' ? waterTotal(localNow().date) : path === 'exercise' ? exerciseTotal(localNow().date) : 0;
  try {
    const res = await api(path, opts);
    if (res?.queued) { toast(QUEUED_MSG); render(); return true; }
    await refresh();
    if (okMsg) toast(okMsg);
    soundFor(path, opts, before);
    return true;
  } catch (e) {
    toast(e.message, true);
    return false;
  }
}

function signOut() {
  S.code = null; S.state = null;
  store.set('code', null); store.set('state', null);
  render();
  checkSetup();
}

// ---------- rendering ----------

function render() {
  // Don't yank the page out from under someone who is typing.
  const active = document.activeElement;
  if (S.code && S.state && active && $('#app main')?.contains(active) && /INPUT|TEXTAREA|SELECT/.test(active.tagName)) return;

  const app = $('#app');
  const scroll = window.scrollY;
  app.replaceChildren();
  if (!S.code) { app.append(S.needsSetup ? viewSetup() : viewLogin()); return; }
  if (!S.state) { app.append(h('div', { class: 'loading' }, 'Loading…')); return; }
  const views = { today: viewToday, meds: viewMeds, appts: viewAppts, notes: viewNotes, report: viewReport, settings: viewSettings };
  app.append(h('main', { class: 'main' }, views[S.tab]()), tabbar());
  window.scrollTo(0, scroll);
}

function setTab(tab) {
  S.tab = tab;
  if (tab !== 'today') S.day = null;
  history.replaceState(null, '', tab === 'today' ? '/' : `/?tab=${tab}`);
  render();
  window.scrollTo(0, 0);
}

// After something is logged, go back to Today and scroll to the top so the new entry is easy to see.
// A dose logged for an earlier day stays on that day.
function goHome(keepDay = false) {
  if (!keepDay) S.day = null;
  if (S.tab !== 'today') setTab('today');
  else { history.replaceState(null, '', '/'); render(); window.scrollTo(0, 0); }
}

function tabbar() {
  const tabs = [['today', 'Today'], ['meds', 'Meds'], ['appts', 'Visits'], ['notes', 'Notes'], ['report', 'Report'], ['settings', 'Settings']];
  return h('nav', { class: 'tabbar', 'aria-label': 'Sections' },
    tabs.map(([id, label]) => h('button', {
      class: `tab${S.tab === id ? ' active' : ''}`, 'aria-current': S.tab === id ? 'page' : null,
      onclick: () => setTab(id),
    }, icon(id), h('span', {}, label))));
}

const header = (title, sub, extra) => h('header', { class: 'page-head' },
  h('div', {}, sub ? h('p', { class: 'eyebrow' }, sub) : null, h('h1', {}, title)), extra);

const section = (title, ...kids) => h('section', { class: 'section' }, title ? h('h2', { class: 'section-title' }, title) : null, kids);

const empty = (text, action) => h('div', { class: 'empty' }, h('p', {}, text), action);

// ---------- login ----------

function viewLogin() {
  const submit = async (e) => {
    e.preventDefault();
    const form = e.target;
    const code = form.code.value.trim();
    const name = form.name.value.trim();
    if (!code || !name) return toast('Please fill in both boxes.', true);
    S.code = code;
    form.querySelector('button').disabled = true;
    try {
      S.state = await api('state');
      store.set('code', code); store.set('name', name); S.name = name;
      store.set('state', JSON.stringify(S.state));
      await refresh();
    } catch (err) {
      S.code = null;
      form.querySelector('button').disabled = false;
      toast(err.message, true);
    }
  };
  return h('div', { class: 'login' },
    h('img', { src: '/icons/icon-192.png', alt: '', class: 'login-icon' }),
    h('h1', {}, 'Care Companion'),
    h('p', { class: 'muted' }, 'Medications, appointments and notes, shared with everyone who helps.'),
    h('form', { class: 'card form', onsubmit: submit },
      field('Family code', h('input', { name: 'code', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', placeholder: 'XXXX-XXXX-XXXX' })),
      field('Your first name', h('input', { name: 'name', autocomplete: 'given-name', placeholder: 'So we know who checked things off' })),
      h('button', { class: 'btn primary block', type: 'submit' }, 'Open')),
    h('p', { class: 'center' }, h('a', { href: '/help' }, 'How to use Care')));
}

// ---------- first-run setup ----------

// A new copy of Care has no family code yet: ask whether it needs setting up (no sign-in needed).
async function checkSetup() {
  try {
    const r = await fetch('/api/setup').then((res) => res.json());
    if (r.error) return toast(r.error, true);
    S.needsSetup = !!r.needsSetup;
    render();
  } catch { /* offline: the sign-in screen still works */ }
}

const makeCode = () => {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return [...crypto.getRandomValues(new Uint8Array(12))].map((b) => abc[b % abc.length]).join('').match(/.{4}/g).join('-');
};

function viewSetup() {
  const submit = async (e) => {
    e.preventDefault();
    const f = e.target;
    const code = f.code.value.trim().toUpperCase();
    const name = f.name.value.trim();
    if (!f.patient.value.trim() || !name) return toast('Please fill in both names.', true);
    if (code.replace(/[^A-Z0-9]/g, '').length < 8) return toast('The family code needs at least 8 letters or numbers.', true);
    f.querySelector('button[type=submit]').disabled = true;
    try {
      const res = await fetch('/api/setup', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, patient_name: f.patient.value, timezone: deviceTz(), temp_unit: f.unit.value }) });
      const r = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(r.error || 'Setup didn’t work. Try again.');
      S.code = code; S.name = name; S.needsSetup = false;
      store.set('code', code); store.set('name', name);
      await refresh({ quiet: false });
      toast('Care is ready');
    } catch (err) {
      f.querySelector('button[type=submit]').disabled = false;
      toast(err.message, true);
    }
  };
  const codeIn = h('input', { name: 'code', value: makeCode(), autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false' });
  return h('div', { class: 'login' },
    h('img', { src: '/icons/icon-192.png', alt: '', class: 'login-icon' }),
    h('h1', {}, 'Welcome to Care'),
    h('p', { class: 'muted' }, 'A few details to finish setting up. This takes a minute and only happens once.'),
    h('form', { class: 'card form', onsubmit: submit },
      field('Who is Care for?', h('input', { name: 'patient', autocomplete: 'off', placeholder: 'Their first name', maxlength: 40 }),
        'Used in a few places, like “How is Sam feeling today?”'),
      field('Your first name', h('input', { name: 'name', autocomplete: 'given-name', placeholder: 'Shown next to things you log' })),
      field('Family code', h('div', { class: 'add-time' }, codeIn,
        h('button', { type: 'button', class: 'btn ghost', onclick: () => { codeIn.value = makeCode(); } }, 'New')),
        'Write this down. Everyone who uses Care types this code once on their phone. Anyone with it can see and change the information, so share it only with people helping.'),
      field('Temperatures in', h('select', { name: 'unit' },
        h('option', { value: 'C', selected: !/^en-US/.test(navigator.language) }, '°C (Celsius)'),
        h('option', { value: 'F', selected: /^en-US/.test(navigator.language) }, '°F (Fahrenheit)'))),
      h('p', { class: 'hint' }, `Reminder times will follow ${deviceTz()}. You can change this later in Settings.`),
      h('button', { class: 'btn primary block', type: 'submit' }, 'Finish setup')),
    h('p', { class: 'center' }, h('a', { href: '/help' }, 'How to use Care')));
}

// ---------- today ----------

function viewToday() {
  const now = localNow();
  const day = S.day || now.date;
  const isToday = day === now.date;
  const meds = S.state.meds.filter((m) => m.active);
  const logs = S.state.logs.filter((l) => l.date === day);
  const slots = doseSlots(day);
  const taken = slots.filter((s) => s.log?.status === 'taken').length;

  const greeting = now.hour < 12 ? 'Good morning' : now.hour < 17 ? 'Good afternoon' : 'Good evening';
  const nav = h('div', { class: 'day-nav' },
    h('button', { class: 'icon-btn', 'aria-label': 'Previous day', onclick: () => { S.day = addDays(day, -1); render(); } }, '‹'),
    isToday ? null : h('button', { class: 'btn small ghost', onclick: () => { S.day = null; render(); } }, 'Today'),
    h('button', { class: 'icon-btn', 'aria-label': 'Next day', onclick: () => { S.day = addDays(day, 1); render(); } }, '›'));

  const out = [header(isToday ? `${greeting}${S.name ? `, ${S.name}` : ''}` : fmtDate(day, { weekday: 'long' }),
    fmtDate(day), nav)];

  out.push(sosButton(), sosBanner());
  out.push(outboxCard());
  if (isToday) out.push(todayTiles(now, meds));

  if (!S.sub && S.state.vapidPublicKey) {
    out.push(h('button', { class: 'banner', onclick: () => setTab('settings') },
      h('strong', {}, 'Turn on reminders for this phone'), h('span', {}, 'Get a notification when it’s time for a dose →')));
  }

  for (const m of S.state.meds.filter(needsRefill)) {
    out.push(h('button', { type: 'button', class: 'card warn refill-card', onclick: () => openRefillSheet(m) },
      h('strong', {}, `Refill ${m.name} soon`),
      h('p', {}, `${amountText(m.pills_left, m)} left. Time to call the pharmacy.`),
      h('span', { class: 'refill-cta' }, 'Got the refill? Tap to update the count →')));
  }

  if (slots.length || chemoApptsOn(day).length) {
    out.push(section(null,
      slots.length ? h('div', { class: 'progress-row' },
        h('span', {}, `${taken} of ${slots.length} doses taken`),
        h('div', { class: 'progress', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': slots.length, 'aria-valuenow': taken },
          h('div', { style: `width:${(taken / slots.length) * 100}%` }))) : null,
      dosePeriods(slots, day, now)));
  } else if (!meds.length) {
    out.push(empty('No medications yet.', h('button', { class: 'btn primary', onclick: () => { setTab('meds'); openMedForm(); } }, 'Add a medication')));
  } else {
    out.push(empty('Nothing scheduled for this day.'));
  }

  // Medicines on a break this day, so nobody wonders where they went.
  const resting = S.state.meds.filter((m) => m.active && (!m.as_needed || m.kind === 'clinic')
    && !(m.start_date && day < m.start_date) && !(m.end_date && day > m.end_date) && breakOn(m, day)).sort(byName);
  if (resting.length) {
    out.push(h('div', { class: 'card break-card' },
      h('strong', {}, `⏸ On a break ${isToday ? 'today' : 'this day'}`),
      resting.map((m) => {
        const c = cycleDay(m, day);
        return h('div', { class: 'break-line' }, h('span', { class: 'break-name' }, m.name),
          h('span', { class: 'muted' }, `${backText(m, day)}${c?.onBreak ? ` · day ${c.day} of ${c.len}` : ''}`));
      })));
  }

  // Doses logged outside the schedule: as-needed, extra, or entered after the fact.
  const extras = logs.filter((l) => l.time.length === 8)
    .map((log) => ({ log, med: S.state.meds.find((m) => m.id === log.med_id) }))
    .filter((x) => x.med)
    .sort((a, b) => doseTime(a.log).localeCompare(doseTime(b.log)));
  if (extras.length) {
    out.push(section('Other doses', h('div', { class: 'list' }, extras.map(({ log, med }) =>
      h('div', { class: 'row dose is-done' },
        h('div', { class: 'row-main' },
          h('div', { class: 'row-time' }, fmtTime(doseTime(log))),
          h('div', { class: 'row-title' }, h('span', { class: 'name-wrap' }, med.name, infoButton(med)), med.dose ? h('span', { class: 'dose' }, ` ${med.dose}`) : null),
          h('div', { class: 'row-sub' }, `${amountText(pillsOf(log, med), med)} · ${med.as_needed ? 'as needed' : 'extra dose'}${log.logged_by ? ` · ${log.logged_by}` : ''}`)),
        h('div', { class: 'done' },
          h('span', { class: 'chip ok' }, '✓ Taken'),
          h('div', { class: 'link-row' },
            h('button', { class: 'link', onclick: () => openDoseEdit([log], med) }, 'Change'),
            h('button', { class: 'link', onclick: () => {
              if (confirm(`Remove this ${med.name} dose?`)) mutate(`log/${log.id}`, { method: 'DELETE' });
            } }, 'Remove'))))))));
  }

  // Past days: the Today cards aren't shown, so offer logging for that day here.
  if (meds.length && !isToday) {
    out.push(h('button', { class: 'btn ghost block', onclick: () => openLogForm(day) }, '+ Log a dose on this day'));
  }

  const upcoming = S.state.appts.filter((a) => wallMs(a.at.slice(0, 10), a.at.slice(11)) >= now.ms
    && a.at.slice(0, 10) <= addDays(now.date, 14));
  if (isToday && upcoming.length) {
    out.push(section('Coming up', h('div', { class: 'list' }, upcoming.slice(0, 3).map(apptRow))));
  }
  return out;
}

// Today's doses split into morning, lunch, supper and bedtime, each with its own colour,
// so it's easy to see which ones belong together. Blister packs go by their slot; other doses by the clock.
const PERIODS = [
  ['morning', '🌅', 'Morning'],
  ['lunch', '☀️', 'Lunch'],
  ['supper', '🍽️', 'Supper'],
  ['bedtime', '🌙', 'Bedtime'],
];
const PACK_PERIOD = { BK: 'morning', LU: 'lunch', SP: 'supper', BD: 'bedtime', HS: 'bedtime' };
function periodOf(s) {
  const code = s.med.as_needed ? '' : slotOf(s.med, s.t);
  if (PACK_PERIOD[code]) return PACK_PERIOD[code];
  return s.t < '05:00' ? 'bedtime' : s.t < '11:00' ? 'morning' : s.t < '15:00' ? 'lunch' : s.t < '19:30' ? 'supper' : 'bedtime';
}

function dosePeriods(slots, day, now) {
  return h('div', { class: 'dose-periods' }, chemoGroup(slots.filter((s) => s.chemo), day, now), PERIODS.map(([key, icon, label]) => {
    const mine = slots.filter((s) => !s.chemo && periodOf(s) === key);
    if (!mine.length) return null;
    const done = mine.filter((s) => s.log).length;
    const taken = mine.filter((s) => s.log?.status === 'taken').length;
    return h('section', { class: `dose-period p-${key}`, 'aria-label': label },
      h('div', { class: 'period-head' },
        h('span', { class: 'period-name' }, h('span', { 'aria-hidden': 'true' }, icon), label),
        h('span', { class: `period-count${done === mine.length ? ' all' : ''}` }, done === mine.length ? (taken === mine.length ? '✓ All taken' : '✓ Done') : `${taken} of ${mine.length} taken`)),
      h('div', { class: 'list' }, doseRowsWithPacks(mine, day, now)));
  }));
}

// On a chemo day: the premeds timed from the appointment, and the drugs given at the clinic (tap when given).
function chemoGroup(slots, day, now) {
  const appts = chemoApptsOn(day);
  if (!appts.length && !slots.length) return null;
  const clinic = S.state.meds.filter((m) => m.active && m.kind === 'clinic' && medOnDate({ ...m, days: [], interval_days: 0 }, day)).sort(byName);
  const given = (m) => S.state.logs.filter((l) => l.med_id === m.id && l.date === day && l.status === 'taken');
  const at = appts[0]?.at.slice(11, 16);
  const clinicRow = (m) => {
    const logs = given(m);
    return h('div', { class: `row dose${logs.length ? ' is-done' : ''}` },
      h('div', { class: 'row-main' },
        h('div', { class: 'row-time' }, at ? fmtTime(at) : 'At the clinic'),
        h('div', { class: 'row-title' }, h('span', { class: 'name-wrap' }, m.name, infoButton(m)), m.dose ? h('span', { class: 'dose' }, ` ${m.dose}`) : null),
        h('div', { class: 'row-sub' }, logs.length ? `Given at ${fmtTime(doseTime(logs[0]))}${logs[0].logged_by ? ` · ${logs[0].logged_by}` : ''}` : 'Given at the clinic')),
      logs.length
        ? h('div', { class: 'done' }, h('span', { class: 'chip ok' }, '✓ Given'),
          h('button', { class: 'link', onclick: () => mutate(`log/${logs[0].id}`, { method: 'DELETE' }) }, 'Undo'))
        : h('div', { class: 'actions' }, h('button', { class: 'btn small primary', onclick: () => {
          const t = day === now.date ? now.time : at || '12:00';
          mutate('log', { method: 'POST', body: { med_id: m.id, date: day, time: `${t}:00`, taken_time: t, status: 'taken', by: S.name } }, `${m.name} given`);
        } }, 'Given')));
  };
  const total = slots.length + clinic.length;
  const done = slots.filter((s) => s.log).length + clinic.filter((m) => given(m).length).length;
  return h('section', { class: 'dose-period p-chemo', 'aria-label': 'Chemo day' },
    h('div', { class: 'period-head' },
      h('span', { class: 'period-name' }, h('span', { 'aria-hidden': 'true' }, '💉'), 'Chemo day'),
      total ? h('span', { class: `period-count${done === total ? ' all' : ''}` }, done === total ? '✓ All done' : `${done} of ${total} done`) : null),
    appts.length ? h('div', { class: 'chemo-appt' }, appts.map((a) => h('span', {}, `${fmtTime(a.at.slice(11, 16))} · ${a.title}${a.location ? ` · ${a.location}` : ''}`))) : null,
    // Who does what: premeds are the family's job (deeper purple), clinic drugs are the clinic's.
    total ? [
      slots.length ? h('div', { class: 'chemo-part mine' },
        h('div', { class: 'chemo-sub' }, h('span', { 'aria-hidden': 'true' }, '🏠'), 'You give these (premeds)'),
        h('div', { class: 'list' }, doseRowsWithPacks(slots, day, now))) : null,
      clinic.length ? h('div', { class: 'chemo-part clinic' },
        h('div', { class: 'chemo-sub' }, h('span', { 'aria-hidden': 'true' }, '🏥'), 'The clinic gives these'),
        h('div', { class: 'list' }, clinic.map(clinicRow))) : null,
    ]
      : h('p', { class: 'chemo-empty' }, 'No premeds set up yet. In Meds, set a medicine to “Before chemo appointments”.'));
}

// Today's doses with each blister pack folded into one row (in time order with the loose doses).
function doseRowsWithPacks(slots, day, now) {
  const packs = new Map();
  const entries = [];
  for (const s of slots) {
    const code = s.med.as_needed ? '' : slotOf(s.med, s.t);
    if (!code) { entries.push({ t: s.t, el: () => doseRow(s, day, now) }); continue; }
    if (!packs.has(code)) {
      packs.set(code, []);
      entries.push({ t: s.t, el: () => packRow(code, packs.get(code), day, now) });
    }
    packs.get(code).push(s);
  }
  return entries.sort((a, b) => a.t.localeCompare(b.t)).map((e) => e.el());
}

function packRow(code, items, day, now) {
  const key = `${day}:${code}`;
  const open = (S.openPacks ||= new Set()).has(key);
  const t = items.map((s) => s.t).sort()[0];
  const pending = items.filter((s) => !s.log);
  const taken = items.filter((s) => s.log?.status === 'taken').length;
  const late = pending.length && now.ms - wallMs(day, t) > 30 * 60e3;
  const all = async (status) => {
    try {
      const takenAt = day === localNow().date ? localNow().time : t;
      let queued = false;
      for (const s of pending) queued = (await api('log', { method: 'POST', body: { med_id: s.med.id, date: day, time: s.t, status, by: S.name, ...(status === 'taken' ? { taken_time: takenAt } : {}) } }))?.queued || queued;
      await refresh();
      toast(queued ? QUEUED_MSG : `${packName(code)} pack ${status === 'taken' ? 'taken' : 'skipped'}`);
    } catch (e) { toast(e.message, true); }
  };
  const undoAll = async () => {
    try {
      for (const s of items.filter((x) => x.log)) await api(`log/${s.log.id}`, { method: 'DELETE' });
      await refresh();
    } catch (e) { toast(e.message, true); }
  };
  const toggle = () => { open ? S.openPacks.delete(key) : S.openPacks.add(key); render(); };

  let right;
  if (!pending.length) {
    right = h('div', { class: 'done' },
      h('span', { class: `chip${taken ? ' ok' : ''}` }, taken === items.length ? '✓ Taken' : `${taken} of ${items.length} taken`),
      h('div', { class: 'link-row' },
        taken ? h('button', { class: 'link', onclick: () => openDoseEdit(items.filter((x) => x.log?.status === 'taken').map((x) => x.log), null, `${packName(code)} blister pack`) }, 'Change') : null,
        h('button', { class: 'link', onclick: undoAll }, 'Undo')));
  } else {
    right = h('div', { class: 'actions' },
      pending.length === items.length ? h('button', { class: 'btn small ghost', onclick: () => all('skipped') }, 'Skip') : null,
      h('button', { class: 'btn small primary', onclick: () => all('taken') }, pending.length === items.length ? 'Taken' : 'Rest taken'));
  }
  return h('div', { class: `pack${open ? ' open' : ''}` },
    h('div', { class: `row dose${pending.length ? '' : ' is-done'}` },
      h('button', { class: 'row-main pack-head', 'aria-expanded': String(open), onclick: toggle },
        h('span', { class: 'row-time' }, fmtTime(t)),
        h('span', { class: 'row-title' }, `${packName(code)} blister pack`),
        h('span', { class: 'row-sub' }, `${items.length} medicine${items.length === 1 ? '' : 's'}${taken && pending.length ? ` · ${taken} taken` : ''} · ${open ? 'hide' : 'show'} list`),
        late ? h('span', { class: 'row-sub late' }, 'Not checked off yet') : null,
        ...pending.filter((s) => s.med.bp_hold_below).map((s) => (bpHold(s.med, day)
          ? h('span', { class: 'row-sub bp-pack hold' }, `⛔ Hold ${s.med.name}: BP low and dizzy`)
          : h('span', { class: 'row-sub bp-pack' }, `🩺 Check BP before ${s.med.name}`)))),
      right),
    open ? h('div', { class: 'pack-items' }, items.map((s) => doseRow(s, day, now))) : null);
}

function doseRow({ med, t, log }, day, now) {
  const late = !log && now.ms - wallMs(day, t) > 30 * 60e3;
  const set = (status) => {
    const held = status === 'taken' && bpHold(med, day);
    if (held && !confirm(`Blood pressure was ${held.systolic}/${held.diastolic} with dizziness today, so the instructions say to hold ${med.name} and call the care team. Mark it as taken anyway?`)) return;
    return mutate('log', { method: 'POST', body: { med_id: med.id, date: day, time: t, status, by: S.name } });
  };
  const undo = () => mutate(`log/${log.id}`, { method: 'DELETE' });

  let right;
  if (log?.status === 'taken') {
    right = h('div', { class: 'done' },
      h('span', { class: 'chip ok' }, '✓ Taken'),
      h('div', { class: 'link-row' },
        h('button', { class: 'link', onclick: () => openDoseEdit([log], med) }, 'Change'),
        h('button', { class: 'link', onclick: undo }, 'Undo')));
  } else if (log?.status === 'skipped') {
    right = h('div', { class: 'done' },
      h('span', { class: 'chip' }, 'Skipped'),
      h('button', { class: 'link', onclick: undo }, 'Undo'));
  } else {
    right = h('div', { class: 'actions' },
      h('button', { class: 'btn small ghost', onclick: () => set('skipped') }, 'Skip'),
      h('button', { class: 'btn small primary', onclick: () => set('taken') }, 'Taken'));
  }

  return h('div', { class: `row dose${log?.status === 'taken' ? ' is-done' : ''}` },
    h('div', { class: 'row-main' },
      h('div', { class: 'row-time' }, fmtTime(t)),
      h('div', { class: 'row-title' }, h('span', { class: 'name-wrap' }, med.name, infoButton(med)), med.dose ? h('span', { class: 'dose' }, ` ${med.dose}`) : null),
      med.instructions ? h('div', { class: 'row-sub' }, med.instructions) : null,
      ruleChips(med),
      !log ? bpDoseNote(med, day) : null,
      late ? h('div', { class: 'row-sub late' }, 'Not checked off yet') : null,
      log ? h('div', { class: 'row-sub' }, [
        log.taken_time ? `Taken at ${fmtTime(log.taken_time)}` : fmtStamp(log.logged_at),
        log.status === 'taken' && (pillsOf(log, med) !== 1 || (med.unit || 'pill') !== 'pill') ? amountText(pillsOf(log, med), med) : null,
        log.logged_by || null,
      ].filter(Boolean).join(' · ')) : null),
    right);
}

// "45 min" or "2 h 10 min"
const fmtAgo = (ms) => {
  const mins = Math.max(0, Math.round(ms / 60e3));
  return mins < 60 ? `${mins} min` : `${Math.floor(mins / 60)} h${mins % 60 ? ` ${mins % 60} min` : ''}`;
};

// When a logged dose was actually taken ("HH:MM").
const doseTime = (log) => log.taken_time || log.time.slice(0, 5);

// Amount taken for a logged dose: what was entered, else the medication's usual amount.
const pillsOf = (log, med) => log.amount ?? med?.pills_per_dose ?? 1;
const UNIT_NAMES = {
  pill: ['pill', 'pills'], mL: ['mL', 'mL'], capful: ['capful', 'capfuls'], packet: ['packet', 'packets'],
  scoop: ['scoop', 'scoops'], puff: ['puff', 'puffs'], patch: ['patch', 'patches'], drop: ['drop', 'drops'], dose: ['dose', 'doses'],
};
const unitWord = (n, med) => (UNIT_NAMES[med?.unit] || UNIT_NAMES.pill)[n === 1 ? 0 : 1];
const amountText = (n, med) => `${fmtCount(n)} ${unitWord(n, med)}`;

function openLogForm(day, medId) {
  const now = localNow();
  const meds = S.state.meds.filter((m) => m.active);
  // A coloured list in groups, A–Z within each. Blister-pack medicines are tucked away at the
  // bottom: they're counted when the pack is checked off, so logging them here would count them twice.
  const groups = [
    ['As needed', 'prn', meds.filter((m) => (m.as_needed && m.kind !== 'clinic' && !isPremed(m)) || isAlsoPrn(m))],
    ['Before chemo (premeds)', 'premed', meds.filter((m) => isPremed(m) && (!inPack(m) || m.id === medId))],
    ['On a schedule', 'sched', meds.filter((m) => !m.as_needed && m.kind !== 'clinic' && !isPremed(m) && (!inPack(m) || m.id === medId))],
    ['Given at the clinic', 'clinic', meds.filter((m) => m.kind === 'clinic')],
  ].map(([title, cls, list]) => [title, cls, list.sort(byName)]).filter(([, , list]) => list.length);
  const packMeds = meds.filter((m) => inPack(m) && m.kind !== 'clinic' && !isPremed(m) && m.id !== medId).sort(byName);
  const medSel = h('input', { type: 'hidden', name: 'med', value: medId ? String(medId) : '' });
  const chosen = h('button', { type: 'button', class: 'med-chosen', hidden: !medId, onclick: () => showList(true) });
  // Search by any name: what's on the label, the scientific name or a brand (e.g. "PEG", "acetaminophen").
  const findText = (m) => [m.name, m.generic, m.dose, ...medSearchNames(`${m.name} ${m.generic || ''}`)].join(' ').toLowerCase();
  // Same drug twice (e.g. a regular oxycodone in the blister pack and a breakthrough one): label which is which.
  const drugKey = (m) => (m.name.toLowerCase().match(/[a-z]{4,}/)?.[0] || '').slice(0, 6);
  const twinsOf = (m) => (isPremed(m) ? [] : meds).filter((x) => x.id !== m.id && x.kind !== 'clinic' && !isPremed(x) && drugKey(x) && drugKey(x) === drugKey(m) && !!x.as_needed !== !!m.as_needed);
  const isBreakthrough = (m) => /break ?(through|out)/i.test(`${m.name} ${m.generic || ''} ${m.instructions || ''} ${m.notes || ''}`);
  const tagOf = (m, cls) => {
    if (cls === 'prn' && isAlsoPrn(m)) return `⚡ Extra dose · also ${m.chemo_before != null ? 'a premed' : (m.slots || []).some(Boolean) ? `in the ${[...new Set(m.slots.filter(Boolean).map(packName))].join(' & ')} pack` : 'on a schedule'}`;
    if (m.kind === 'clinic' || !twinsOf(m).length) return null;
    if (m.as_needed) return isBreakthrough(m) ? '⚡ Breakthrough · as needed' : '⚡ As needed · extra dose';
    const packs = [...new Set((m.slots || []).filter(Boolean).map(packName))];
    return `Regular dose${packs.length ? ` · in the ${packs.join(' & ')} pack${packs.length > 1 ? 's' : ''}` : ` · ${m.times.map(fmtTime).join(', ')}`}`;
  };
  const pickBtn = (m, cls) => {
    const tag = tagOf(m, cls);
    return h('button', { type: 'button', class: `med-pick ${cls}${tag ? (m.as_needed || cls === 'prn' ? ' twin-prn' : ' twin-regular') : ''}`, 'data-find': findText(m), onclick: () => choose(m, cls) },
      medLabel(m), tag ? h('span', { class: 'pick-tag' }, tag) : null);
  };
  const noMatch = h('p', { class: 'hint center', hidden: true }, 'No medicine matches. Try another name.');
  const search = h('input', { type: 'search', class: 'med-search', placeholder: '🔍 Search, e.g. PEG or Tylenol', 'aria-label': 'Search medicines',
    autocomplete: 'off', autocorrect: 'off', spellcheck: 'false', oninput: () => filter() });
  // As you type, the best matches show right under the box: names that start with what you typed first,
  // then other names (scientific, brand), then near-misses for a typo ("tylenl" still finds Tylenol).
  const GROUP_NAMES = { prn: 'As needed', premed: 'Before chemo', sched: 'On a schedule', clinic: 'At the clinic', pack: 'In a blister pack' };
  const everyPick = [...groups.flatMap(([, cls, list]) => list.map((m) => [m, cls])), ...packMeds.map((m) => [m, 'pack'])];
  const results = h('div', { class: 'med-results', hidden: true });
  const score = (m, q) => {
    const name = m.name.toLowerCase();
    const words = (t) => t.split(/[^a-z0-9]+/).filter(Boolean);
    if (name.startsWith(q)) return 0;
    if (words(name).some((w) => w.startsWith(q))) return 1;
    const all = words(findText(m));
    if (all.some((w) => w.startsWith(q))) return 2;
    if (q.length >= 3 && findText(m).includes(q)) return 3;
    if (q.length >= 4) {
      const max = q.length >= 7 ? 2 : 1;
      if (all.some((w) => editDistance(q, w.slice(0, q.length)) <= max || editDistance(q, w) <= max)) return 4;
    }
    return null;
  };
  let firstHit = null;
  const filter = () => {
    const q = search.value.trim().toLowerCase().replace(/\s+/g, ' ');
    const typing = !!q;
    medList.querySelectorAll('.med-group').forEach((g) => { g.hidden = typing; });
    results.hidden = !typing;
    firstHit = null;
    if (!typing) { noMatch.hidden = true; return; }
    const hits = everyPick.map(([m, cls], i) => ({ m, cls, i, s: score(m, q) })).filter((x) => x.s != null)
      .sort((a, b) => a.s - b.s || a.i - b.i);
    firstHit = hits[0] || null;
    results.replaceChildren(...hits.map(({ m, cls }) => {
      const b = pickBtn(m, cls);
      b.append(h('span', { class: 'pick-group' }, GROUP_NAMES[cls]));
      return b;
    }));
    noMatch.hidden = hits.length > 0;
    medList.scrollTop = 0;
  };
  // Enter picks the top match.
  search.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); if (firstHit) choose(firstHit.m, firstHit.cls); } });
  // While searching, the sheet moves to the top of the screen so the matches sit above the keyboard.
  const pinTop = (on) => {
    const overlay = form.closest('.overlay');
    if (!overlay) return;
    overlay.classList.toggle('pin-top', on);
    fitList();
  };
  const fitList = () => {
    const overlay = form.closest('.overlay');
    if (!overlay?.classList.contains('pin-top') || medList.hidden) { medList.style.maxHeight = ''; return; }
    const vv = window.visualViewport;
    const bottom = vv ? vv.offsetTop + vv.height : window.innerHeight;
    medList.style.maxHeight = `${Math.max(180, bottom - medList.getBoundingClientRect().top - 12)}px`;
  };
  search.addEventListener('focus', () => { pinTop(true); setTimeout(fitList, 350); });
  search.addEventListener('blur', () => { if (!search.value.trim()) setTimeout(() => { if (document.activeElement !== search) pinTop(false); }, 200); });
  window.visualViewport?.addEventListener('resize', fitList);
  const medList = h('div', { class: 'med-picker', hidden: !!medId },
    h('div', { class: 'med-search-wrap' }, search),
    noMatch,
    results,
    groups.map(([title, cls, list]) => h('div', { class: `med-group ${cls}` },
      h('div', { class: 'med-group-title' }, title), list.map((m) => pickBtn(m, cls)))),
    packMeds.length ? h('details', { class: 'med-group pack' },
      h('summary', { class: 'med-group-title' }, `In a blister pack (${packMeds.length})`),
      h('p', { class: 'hint' }, 'These are counted when the pack is checked off on Today. Only log one here for an extra pill outside the pack.'),
      packMeds.map((m) => pickBtn(m, 'pack'))) : null);
  const showList = (open) => { medList.hidden = !open; chosen.hidden = open; if (open) { twinWarn.hidden = true; search.value = ''; filter(); } else { search.blur(); pinTop(false); } };
  // Picking the regular one when a breakthrough one exists: say so, with a one-tap switch.
  const twinWarn = h('div', { class: 'limit-note warn twin-warn', hidden: true });
  let asExtra = false; // picked from the As needed group: an extra dose, not a scheduled one
  const choose = (m, cls) => {
    medSel.value = String(m.id);
    asExtra = cls === 'prn' && isAlsoPrn(m);
    const tag = tagOf(m, cls);
    chosen.replaceChildren(h('span', { class: 'chosen-name' }, medLabel(m), tag ? h('span', { class: `pick-tag${m.as_needed || asExtra ? ' prn' : ''}` }, tag) : null),
      h('span', { class: 'link' }, 'Change'));
    const prnTwin = !m.as_needed && twinsOf(m).find((x) => x.as_needed);
    twinWarn.hidden = !prnTwin;
    if (prnTwin) {
      twinWarn.replaceChildren(
        h('span', {}, `⚠️ This is the regular ${m.name}${(m.slots || []).some(Boolean) ? ' from the blister pack' : ''}, not the ${isBreakthrough(prnTwin) ? 'breakthrough' : 'as-needed'} one.`),
        h('button', { type: 'button', class: 'btn small primary', onclick: () => choose(prnTwin) }, `Switch to ${medLabel(prnTwin)}`));
    }
    showList(false);
    medSel.dispatchEvent(new Event('change'));
  };
  if (medId) { const m = meds.find((x) => x.id === medId); if (m) choose(m); }
  const dateIn = h('input', { name: 'date', type: 'date', required: true, max: now.date, value: day });
  const timeIn = h('input', { name: 'time', type: 'time', required: true, value: day === now.date ? now.time : '' });
  const slotSel = h('select', { name: 'slot' });
  const slotField = field('Which dose was this?', slotSel);

  const pillsIn = h('input', { name: 'pills', type: 'number', inputmode: 'decimal', min: 0.5, max: 1000, step: 0.5, required: true, 'aria-label': 'Amount' });
  let stepBy = 1; // mL go up and down by 5, everything else by 1
  const step = (dir) => { pillsIn.value = String(Math.max(0.5, (Number(pillsIn.value) || 0) + dir * stepBy)); };
  const pillsField = field('Number of pills', h('div', { class: 'stepper' },
    h('button', { type: 'button', class: 'btn ghost', 'aria-label': 'Less', onclick: () => step(-1) }, '−'),
    pillsIn,
    h('button', { type: 'button', class: 'btn ghost', 'aria-label': 'More', onclick: () => step(1) }, '+')));
  const setUsualPills = () => {
    const med = meds.find((m) => String(m.id) === medSel.value);
    const unit = med?.unit || 'pill';
    pillsIn.value = String(med?.pills_per_dose ?? 1);
    stepBy = unit === 'mL' ? 5 : 1;
    pillsField.querySelector('.label').textContent = unit === 'pill' ? 'Number of pills' : `Amount (${UNIT_NAMES[unit][1]})`;
  };
  medSel.addEventListener('change', setUsualPills);
  setUsualPills();

  // Offer the scheduled doses on that day that aren't checked off yet, nearest time first.
  const refreshSlots = () => {
    const med = meds.find((m) => String(m.id) === medSel.value);
    const date = dateIn.value;
    const open = med && !med.as_needed && date
      ? doseTimes(med, date).filter((t) => !S.state.logs.some((l) => l.med_id === med.id && l.date === date && l.time === t))
      : [];
    const at = timeIn.value ? wallMs(date || now.date, timeIn.value) : null;
    if (at != null) open.sort((a, b) => Math.abs(wallMs(date, a) - at) - Math.abs(wallMs(date, b) - at));
    slotSel.replaceChildren(
      ...open.map((t) => h('option', { value: t }, `The ${fmtTime(t)} dose`)),
      h('option', { value: 'extra', selected: asExtra }, med?.as_needed || asExtra ? 'An as-needed dose' : 'An extra dose (not on the schedule)'));
    slotField.hidden = !open.length;
  };
  // As-needed limits from the label: a gentle heads-up, never a block.
  const limitNote = h('p', { class: 'limit-note', hidden: true });
  const checkLimits = () => {
    const med = meds.find((m) => String(m.id) === medSel.value);
    limitNote.hidden = true;
    if (!med || !(med.as_needed || isAlsoPrn(med)) || med.kind === 'clinic' || !dateIn.value) return;
    const at = wallMs(dateIn.value, timeIn.value || localNow().time);
    const taken = S.state.logs.filter((l) => l.med_id === med.id && l.status === 'taken')
      .map((l) => ({ l, ms: wallMs(l.date, doseTime(l)) })).filter((x) => x.ms <= at).sort((a, b) => b.ms - a.ms);
    const msgs = [];
    const prev = taken[0];
    if (prev && med.prn_min_hours && at - prev.ms < med.prn_min_hours * 3600e3) {
      msgs.push(`The last dose was ${fmtAgo(at - prev.ms)} ago; the label says at least ${fmtCount(med.prn_min_hours)} hour${med.prn_min_hours == 1 ? '' : 's'} between doses.`);
    }
    const sameDay = taken.filter((x) => x.l.date === dateIn.value).length;
    if (med.prn_max_day && sameDay >= med.prn_max_day) {
      msgs.push(`Already ${sameDay} dose${sameDay === 1 ? '' : 's'} that day${isAlsoPrn(med) ? ' (scheduled and extra together)' : ''}; the label says up to ${fmtCount(med.prn_max_day)} a day.`);
    }
    limitNote.textContent = msgs.length ? `⚠️ ${msgs.join(' ')} Check with the care team if unsure.`
      : prev ? `Last dose: ${fmtAgo(at - prev.ms)} ago.` : '';
    limitNote.className = `limit-note${msgs.length ? ' warn' : ''}`;
    limitNote.hidden = !limitNote.textContent;
  };
  [medSel, dateIn, timeIn].forEach((el) => el.addEventListener('change', () => { refreshSlots(); checkLimits(); }));
  refreshSlots();
  checkLimits();

  const form = h('form', { class: 'form', onsubmit: async (e) => {
    e.preventDefault();
    if (!medSel.value) return toast('Choose a medicine first.', true);
    const medId = Number(medSel.value);
    const date = dateIn.value;
    const time = timeIn.value;
    if (wallMs(date, time) > localNow().ms + 5 * 60e3) return toast('That time is in the future.', true);
    let slot = slotSel.value;
    if (slot === 'extra') {
      // Extra doses are stored with seconds so several can share a minute.
      const used = new Set(S.state.logs.filter((l) => l.med_id === medId && l.date === date).map((l) => l.time));
      let s = 0;
      while (s < 59 && used.has(`${time}:${String(s).padStart(2, '0')}`)) s++;
      slot = `${time}:${String(s).padStart(2, '0')}`;
    }
    const ok = await mutate('log', { method: 'POST', body: {
      med_id: medId, date, time: slot, taken_time: time, amount: Number(pillsIn.value), status: 'taken', by: S.name,
    } }, 'Dose logged');
    if (ok) { close(); goHome(true); }
  } },
  h('div', { class: 'field' }, h('span', { class: 'label' }, 'Medication'), medSel, chosen, twinWarn, medList),
  h('div', { class: 'grid2' }, field('Date', dateIn), field('Time taken', timeIn)),
  pillsField,
  limitNote,
  slotField,
  h('button', { class: 'btn primary block', type: 'submit' }, 'Log dose'));
  const close = openSheet('Log a dose', form);
}

// Change when taken doses were taken (and, for a single dose, how much). For a blister pack,
// all its taken doses move to the new time together.
function openDoseEdit(logs, med, title) {
  const one = logs.length === 1 ? logs[0] : null;
  med ||= one && S.state.meds.find((m) => m.id === one.med_id);
  const extra = one && one.time.length === 8; // as-needed or extra: not tied to a scheduled slot
  const dateIn = h('input', { type: 'date', required: true, max: localNow().date, value: one?.date || logs[0].date, disabled: !extra });
  const timeIn = h('input', { type: 'time', required: true, value: doseTime(logs[0]) });
  const unit = med?.unit || 'pill';
  const stepBy = unit === 'mL' ? 5 : 1;
  const pillsIn = one ? h('input', { type: 'number', inputmode: 'decimal', min: 0.5, max: 1000, step: 0.5, required: true,
    'aria-label': 'Amount', value: String(pillsOf(one, med)) }) : null;
  const step = (dir) => { pillsIn.value = String(Math.max(0.5, (Number(pillsIn.value) || 0) + dir * stepBy)); };

  const form = h('form', { class: 'form', onsubmit: async (e) => {
    e.preventDefault();
    if (wallMs(dateIn.value, timeIn.value) > localNow().ms + 5 * 60e3) return toast('That time is in the future.', true);
    try {
      for (const log of logs) {
        await api(`log/${log.id}`, { method: 'POST', body: {
          date: dateIn.value, taken_time: timeIn.value, ...(pillsIn ? { amount: Number(pillsIn.value) } : {}),
        } });
      }
      await refresh();
      toast('Dose changed');
      close();
      goHome(true);
    } catch (err) { toast(err.message, true); }
  } },
    h('p', { class: 'muted' }, title || [medLabel(med), one && !extra ? `the ${fmtTime(one.time)} dose` : null].filter(Boolean).join(' · ')),
    h('div', { class: 'grid2' }, field('Date', dateIn), field('Time taken', timeIn)),
    extra || !one ? null : h('p', { class: 'hint' }, 'A scheduled dose stays on its day. To move it to another day, undo it and log it on that day.'),
    pillsIn ? field(unit === 'pill' ? 'Number of pills' : `Amount (${UNIT_NAMES[unit][1]})`, h('div', { class: 'stepper' },
      h('button', { type: 'button', class: 'btn ghost', 'aria-label': 'Less', onclick: () => step(-1) }, '−'),
      pillsIn,
      h('button', { type: 'button', class: 'btn ghost', 'aria-label': 'More', onclick: () => step(1) }, '+'))) : null,
    !one ? h('p', { class: 'hint' }, `Moves all ${logs.length} taken medicines in this pack to the new time.`) : null,
    h('button', { class: 'btn primary block', type: 'submit' }, 'Save'));
  const close = openSheet(logs.length > 1 ? 'Change pack time' : 'Change dose', form);
}

// ---------- pain ----------

const painWord = (n) => (n === 0 ? 'No pain' : n <= 3 ? 'Mild' : n <= 6 ? 'Moderate' : n <= 9 ? 'Severe' : 'Worst possible');
const byWhen = (a, b) => `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`) || a.id - b.id;

function openPainSheet() {
  const now = localNow();
  let score = null;
  const word = h('p', { class: 'pain-word', 'aria-live': 'polite' }, 'Tap a number');
  const saveBtn = h('button', { class: 'btn primary block', type: 'submit', disabled: true }, 'Save');
  const btns = Array.from({ length: 11 }, (_, n) => h('button', {
    type: 'button', class: 'pain-btn', 'aria-pressed': 'false', 'aria-label': `${n}, ${painWord(n)}`,
    onclick: () => {
      score = n;
      btns.forEach((b, i) => b.setAttribute('aria-pressed', String(i === n)));
      word.textContent = `${n} · ${painWord(n)}`;
      saveBtn.disabled = false;
    },
  }, String(n)));
  const note = h('textarea', { name: 'note', rows: 2, placeholder: 'Where does it hurt? Anything that helped? (optional)' });
  const dateIn = h('input', { type: 'date', value: now.date, max: now.date });
  const timeIn = h('input', { type: 'time', value: now.time });

  const form = h('form', { class: 'form', onsubmit: async (e) => {
    e.preventDefault();
    if (score == null) return;
    if (wallMs(dateIn.value, timeIn.value) > localNow().ms + 5 * 60e3) return toast('That time is in the future.', true);
    const ok = await mutate('pain', { method: 'POST', body: {
      score, note: note.value, date: dateIn.value, time: timeIn.value, by: S.name,
    } }, 'Pain rating saved');
    if (ok) { close(); goHome(); }
  } },
  h('div', { class: 'pain-grid', role: 'group', 'aria-label': 'Pain from 0 to 10' }, btns),
  h('div', { class: 'pain-scale', 'aria-hidden': 'true' }, h('span', {}, '0 = no pain'), h('span', {}, '10 = worst')),
  word,
  note,
  h('details', { class: 'more' }, h('summary', {}, 'This was earlier'),
    h('div', { class: 'grid2' }, field('Date', dateIn), field('Time', timeIn))),
  saveBtn);
  const close = openSheet('Rate your pain', form);
}

// ---------- water ----------

const fmtMl = (n) => `${Math.round(n).toLocaleString('en-US')} mL`;
const waterOn = (day) => (S.state.water || []).filter((w) => w.date === day).sort(byWhen);
const waterTotal = (day) => waterOn(day).reduce((n, w) => n + w.ml, 0);
const containers = () => S.state.waterContainers || [];

const logWater = (ml, label) => mutate('water', { method: 'POST', body: { ml, label, by: S.name } }, `Added ${label ? `${label} (${fmtMl(ml)})` : fmtMl(ml)}`);

function openWaterSheet() {
  const now = localNow();
  const amount = h('input', { type: 'number', inputmode: 'numeric', min: 1, max: 5000, step: 10, placeholder: 'e.g. 150', 'aria-label': 'Amount in mL' });
  const body = h('div', { class: 'form' });
  const fill = () => {
    const today = waterOn(now.date);
    body.replaceChildren(
      h('p', { class: 'water-big' }, fmtMl(waterTotal(now.date)), S.state.waterGoal ? h('span', { class: 'muted' }, ` of ${fmtMl(S.state.waterGoal)}`) : null),
      h('div', { class: 'water-btns' }, containers().map((c) => h('button', { class: 'btn small', onclick: async () => {
        if (await logWater(c.ml, c.name)) { close(); goHome(); }
      } }, `+ ${c.name}`, h('span', { class: 'water-ml' }, fmtMl(c.ml))))),
      field('Other amount (mL)', h('div', { class: 'add-time' }, amount,
        h('button', { type: 'button', class: 'btn ghost', onclick: async () => {
          const ml = Math.round(Number(amount.value));
          if (!(ml > 0 && ml <= 5000)) return toast('Enter an amount between 1 and 5,000 mL.', true);
          if (await logWater(ml, '')) { close(); goHome(); }
        } }, 'Add')), 'For part of a container, e.g. half a Yeti.'),
      today.length ? h('div', { class: 'list' }, [...today].reverse().map((w) => h('div', { class: 'row' },
        h('div', { class: 'row-main' },
          h('div', { class: 'row-title' }, fmtMl(w.ml), w.label ? h('span', { class: 'dose' }, ` ${w.label}`) : null),
          h('div', { class: 'row-sub' }, `${fmtTime(w.time)}${w.created_by ? ` · ${w.created_by}` : ''}`)),
        h('button', { class: 'link', onclick: async () => {
          if (await mutate(`water/${w.id}`, { method: 'DELETE' }, 'Removed')) fill();
        } }, 'Remove')))) : h('p', { class: 'muted' }, 'Nothing logged yet today.'),
      h('button', { type: 'button', class: 'btn ghost block', onclick: () => { close(); setTab('settings'); } }, 'Change containers or daily goal'));
  };
  fill();
  const close = openSheet('Water', body);
}

// ---------- exercise ----------

const ACTIVITIES = ['Walk', 'Stretching', 'Yoga', 'Bike', 'Strength', 'Other'];
const exerciseOn = (day) => (S.state.exercise || []).filter((x) => x.date === day).sort(byWhen);
const exerciseTotal = (day) => exerciseOn(day).reduce((n, x) => n + x.minutes, 0);
const fmtMin = (n) => `${n} min`;

function openExerciseSheet() {
  const now = localNow();
  let activity = 'Walk';
  let minutes = null;
  const actBtns = ACTIVITIES.map((a) => h('button', {
    type: 'button', class: 'chip-toggle', 'aria-pressed': String(a === activity),
    onclick: () => { activity = a; actBtns.forEach((b) => b.setAttribute('aria-pressed', String(b.textContent === a))); },
  }, a));
  const custom = h('input', { type: 'number', inputmode: 'numeric', min: 1, max: 600, placeholder: 'Other', class: 'min-other', 'aria-label': 'Minutes',
    oninput: () => { minutes = Math.round(Number(custom.value)) || null; minBtns.forEach((b) => b.setAttribute('aria-pressed', 'false')); } });
  const minBtns = [5, 10, 15, 20, 30, 45, 60].map((m) => h('button', {
    type: 'button', class: 'chip-toggle', 'aria-pressed': 'false',
    onclick: () => { minutes = m; custom.value = ''; minBtns.forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.m) === m))); },
    'data-m': m,
  }, `${m}`));
  const note = h('input', { placeholder: 'Note (optional), e.g. around the block', maxlength: 500 });
  const dateIn = h('input', { type: 'date', value: now.date, max: now.date });
  const timeIn = h('input', { type: 'time', value: now.time });
  const list = h('div');

  const fillList = () => {
    const today = exerciseOn(now.date);
    list.replaceChildren(...(today.length ? [section(`Today · ${fmtMin(exerciseTotal(now.date))}`, h('div', { class: 'list' }, [...today].reverse().map((x) => h('div', { class: 'row' },
        h('div', { class: 'row-main' },
          h('div', { class: 'row-title' }, fmtMin(x.minutes), x.activity ? h('span', { class: 'dose' }, ` ${x.activity}`) : null),
          h('div', { class: 'row-sub' }, [fmtTime(x.time), x.note, x.created_by].filter(Boolean).join(' · '))),
        h('button', { type: 'button', class: 'link', onclick: async () => {
          if (await mutate(`exercise/${x.id}`, { method: 'DELETE' }, 'Removed')) fillList();
        } }, 'Remove')))))] : []));
  };

  const form = h('form', { class: 'form', onsubmit: async (e) => {
    e.preventDefault();
    if (!(minutes > 0 && minutes <= 600)) return toast('Pick how many minutes.', true);
    if (wallMs(dateIn.value, timeIn.value) > localNow().ms + 5 * 60e3) return toast('That time is in the future.', true);
    const ok = await mutate('exercise', { method: 'POST', body: {
      minutes, activity, note: note.value, date: dateIn.value, time: timeIn.value, by: S.name,
    } }, `Logged ${fmtMin(minutes)} ${activity.toLowerCase()}`);
    if (ok) { close(); goHome(); }
  } },
  h('span', { class: 'label' }, 'What'), h('div', { class: 'chips' }, actBtns),
  h('span', { class: 'label' }, 'How many minutes'), h('div', { class: 'chips' }, minBtns, custom),
  note,
  h('details', { class: 'more' }, h('summary', {}, 'This was earlier'),
    h('div', { class: 'grid2' }, field('Date', dateIn), field('Started', timeIn))),
  h('button', { class: 'btn primary block', type: 'submit' }, 'Save'),
  list);
  fillList();
  const close = openSheet('Log exercise', form);
}

// ---------- Today tiles ----------

const whenLabel = (date, time, now) => (date === now.date ? fmtTime(time)
  : date === addDays(now.date, -1) ? `yesterday ${fmtTime(time)}` : shortDate(date));

// Six quick tiles keep Today short however many things are being tracked.
function todayTiles(now, meds) {
  const tile = (label, value, sub, onclick, cls = '', extra = null) => h('button', { class: `tile ${cls}`, onclick },
    h('span', { class: 'tile-label' }, label), h('span', { class: 'tile-value' }, value), extra, h('span', { class: 'tile-sub' }, sub));

  const pain = [...(S.state.pain || [])].sort(byWhen).at(-1);
  const extra = S.state.logs.filter((l) => l.status === 'taken' && l.time.length === 8)
    .sort((a, b) => `${a.date}${doseTime(a)}`.localeCompare(`${b.date}${doseTime(b)}`)).at(-1);
  const extraMed = extra && S.state.meds.find((m) => m.id === extra.med_id);
  const temp = [...(S.state.temps || [])].sort(byWhen).at(-1);
  // Stay red for a day after any fever or chills, even if a later reading is normal.
  const recentFever = [...(S.state.temps || [])].sort(byWhen).reverse()
    .find((t) => (t.temp_f >= feverF() || t.chills) && now.ms - wallMs(t.date, t.time) < 24 * 3600e3);
  const partNow = checkinPart(now.time);
  const doneParts = new Set(checkinsOn(now.date).map((c) => checkinPart(c.time)));
  const checkedIn = doneParts.has(partNow);
  const partLabel = CHECKIN_PARTS.find(([k]) => k === partNow)[2].toLowerCase();
  const partDots = h('span', { class: 'checkin-parts' }, CHECKIN_PARTS.map(([k, icon, label]) =>
    h('span', { class: `checkin-part${doneParts.has(k) ? ' done' : ''}${k === partNow ? ' now' : ''}` }, `${icon} ${label}${doneParts.has(k) ? ' ✓' : ''}`)));
  const water = waterTotal(now.date);
  const wGoal = S.state.waterGoal || 0;
  const ex = exerciseTotal(now.date);
  const xGoal = S.state.exerciseGoal || 0;

  return evenTiles(h('div', { class: 'tiles' },
    // Today's symptom check-in sits at the top and stands out until it's done.
    // Three a day: energy and symptoms often change a lot between morning and evening.
    checkedIn ? h('button', { class: 'tile wide checkin-tile done', onclick: () => openCheckinSheet() },
        h('span', { class: 'tile-label' }, 'Today’s symptoms'),
        h('span', { class: 'tile-value' }, doneParts.size === 3 ? 'All three done ✓' : `${partLabel[0].toUpperCase()}${partLabel.slice(1)} done ✓`),
        partDots, h('span', { class: 'tile-sub' }, 'Tap to update'))
      : h('button', { class: 'tile wide checkin-tile todo', onclick: () => openCheckinSheet() },
        h('span', { class: 'checkin-cta' }, `Log this ${partLabel}’s symptoms`),
        h('span', { class: 'tile-sub' }, doneParts.size ? 'Starts from the last check-in today: change what’s different' : 'Tiredness, dizziness, nausea, sleep… takes about a minute'),
        partDots),
    episodeTile(),
    tile('Pain', pain ? `${pain.score}/10` : 'Rate', pain ? whenLabel(pain.date, pain.time, now) : 'Tap to rate 0–10', () => openPainSheet()),
    meds.length ? tile('Medicine', 'As needed', extraMed ? `Last: ${extraMed.name} · ${whenLabel(extra.date, doseTime(extra), now)}` : 'Or an extra dose',
      () => openLogForm(now.date)) : null,
    tile('Temperature', temp ? `${fmtTemp(temp.temp_f)}` : 'Take', recentFever ? `Fever ${fmtTemp(recentFever.temp_f)} ${whenLabel(recentFever.date, recentFever.time, now)} · call team` : temp ? whenLabel(temp.date, temp.time, now) : 'Log a reading',
      () => openTempSheet(), recentFever ? 'alert' : ''),
    (() => {
      const v = [...(S.state.vitals || [])].sort(byWhen).at(-1);
      const off = v && vitalWarnings(v).length && now.ms - wallMs(v.date, v.time) < 24 * 3600e3;
      const value = !v ? 'Log' : v.systolic != null ? `${v.systolic}/${v.diastolic}` : v.pulse != null ? `${v.pulse} bpm` : `${v.spo2}%`;
      const rest = v ? [v.systolic != null && v.pulse != null ? `HR ${v.pulse}` : null, (v.systolic != null || v.pulse != null) && v.spo2 != null ? `O₂ ${v.spo2}%` : null] : [];
      return tile('BP & heart rate', value, v ? [...rest, whenLabel(v.date, v.time, now)].filter(Boolean).join(' · ') : 'Blood pressure, pulse, oxygen',
        () => openVitalsSheet(), off ? 'alert' : '');
    })(),
    (() => {
      const all = [...(S.state.weights || [])].sort(byWhen);
      const w = all.at(-1);
      // Change from the last reading at least a week before, if there is one.
      const before = w && [...all].reverse().find((x) => x.date <= addDays(w.date, -7));
      const change = before ? weightChange(before.kg, w.kg) : '';
      return tile('Weight', w ? fmtWeight(w.kg) : 'Log', w ? [whenLabel(w.date, w.time, now), change ? `${change} in ${Math.round((Date.parse(w.date) - Date.parse(before.date)) / 864e5)} days` : null].filter(Boolean).join(' · ') : 'Log a weight',
        () => openWeightSheet());
    })(),
    (() => {
      // Bowels: today's count, the last one, and a nudge after 3 days without (opioids constipate).
      const todays = bowelOn(now.date);
      const gap = daysSinceBowel(now);
      const last = [...(S.state.bowel || [])].sort(byWhen).at(-1);
      const sub = gap != null && gap >= 3 ? `None in ${gap} days · tell the team`
        : last ? `Last: ${last.type ? STOOL[last.type - 1][1].toLowerCase() : 'logged'} · ${whenLabel(last.date, last.time, now)}` : 'Log a bowel movement';
      return tile('Bowels', todays.length ? `${todays.length} today` : 'Log', sub, () => openBowelSheet(), gap != null && gap >= 3 ? 'alert' : '');
    })(),
    tile('Water', fmtMl(water), wGoal ? `of ${fmtMl(wGoal)}` : 'today', () => openWaterSheet(), '',
      wGoal ? h('span', { class: 'tile-bar' }, h('span', { style: `width:${Math.min(100, (water / wGoal) * 100)}%` })) : null),
    tile('Exercise', fmtMin(ex), xGoal ? `of ${fmtMin(xGoal)}${ex >= xGoal ? ' 🎉' : ''}` : 'today', () => openExerciseSheet())));
}

// Tiles sit two to a row; a lone tile at the end spans the row.
function evenTiles(grid) {
  const half = [...grid.children].filter((t) => !t.classList.contains('wide'));
  if (half.length % 2) half.at(-1).classList.add('wide', 'wide-end');
  return grid;
}

// ---------- symptom episodes (timed) ----------

const EPISODE_NAMES = ['Back spasm', 'Neck spasm', 'Pain', 'Nausea', 'Vomiting', 'Dizziness', 'Headache', 'Short of breath', 'Chills', 'Anxiety'];
const episodesOn = (day) => (S.state.episodes || []).filter((e) => e.date === day);
const running = () => (S.state.episodes || []).filter((e) => !e.ended_at);
const epMinutes = (e) => Math.max(0, ((e.ended_at ? Date.parse(e.ended_at) : Date.now()) - Date.parse(e.started_at)) / 60e3);
const fmtLength = (mins) => (mins < 1 ? `${Math.round(mins * 60)} sec` : fmtAgo(mins * 60e3));
// "4:07" or "1:02:45" since a start time; ticked every second by the clock at the bottom of this file.
function fmtElapsed(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = String(s % 60).padStart(2, '0');
  return hh ? `${hh}:${String(mm).padStart(2, '0')}:${ss}` : `${mm}:${ss}`;
}
// Saved without a length (it ends at its start time), or still going.
const noLength = (e) => !!e.ended_at && e.ended_at === e.started_at;
const lengthText = (e) => (!e.ended_at ? 'still going' : noLength(e) ? 'length not noted' : fmtLength(epMinutes(e)));
const episodeLabel = (e) => `${e.name} · ${e.severity === 'major' ? 'Major' : 'Minor'}${e.area ? ` · ${e.area}` : ''}`;

// The wide tile at the top of Today: a live timer with Stop while something is happening.
function episodeTile() {
  const live = running();
  if (!live.length) {
    return h('button', { class: 'tile wide ep-tile', onclick: () => openEpisodeSheet() },
      h('span', { class: 'tile-label' }, 'Symptom'),
      h('span', { class: 'ep-cta' }, 'Something happening? Log it or time it'),
      h('span', { class: 'tile-sub' }, (() => {
        const last = [...(S.state.episodes || [])].sort((a, b) => a.started_at.localeCompare(b.started_at)).at(-1);
        return last ? `Last: ${last.name} (${last.severity}) · ${whenLabel(last.date, last.time, localNow())}${noLength(last) ? '' : ` · ${lengthText(last)}`}` : 'Minor or major, with how long it lasts';
      })()));
  }
  return h('div', { class: `tile wide ep-tile running${live.some((e) => e.severity === 'major') ? ' major' : ''}` },
    live.map((e) => h('div', { class: 'ep-live' },
      h('div', { class: 'ep-live-text' },
        h('span', { class: 'tile-label' }, episodeLabel(e)),
        h('span', { class: 'ep-timer', 'data-since': Date.parse(e.started_at) }, fmtElapsed(Date.now() - Date.parse(e.started_at)))),
      h('button', { class: 'btn ep-stop', onclick: () => mutate(`stop/${e.id}`, { method: 'POST', body: {} },
        `${e.name} stopped after ${fmtLength(epMinutes(e))}`) }, 'Stop'))),
    h('button', { class: 'link ep-more', onclick: () => openEpisodeSheet() }, '+ Log another symptom'));
}

function openEpisodeSheet() {
  // Names typed before become buttons too, but only ones that read like a name: anything with
  // numbers in it (a time, "4 seconds") or very long was really a note, so it isn't offered again.
  const used = [...new Set((S.state.episodes || []).map((e) => e.name))].filter((n) => n.length <= 30 && !/\d/.test(n));
  const names = [...new Set([...EPISODE_NAMES, ...used])];
  let name = null, severity = null, area = '';
  const chipRow = (options, isOn, pick) => {
    const btns = options.map((o) => h('button', { type: 'button', class: 'chip-toggle', 'aria-pressed': String(isOn(o)),
      onclick: () => { pick(o); btns.forEach((b, i) => b.setAttribute('aria-pressed', String(isOn(options[i])))); update(); } }, o));
    return h('div', { class: 'chips' }, btns);
  };
  // A symptom that isn't listed goes behind "Other", so the name box isn't mistaken for the note.
  const OTHER = 'Other…';
  let otherOn = false;
  const other = h('input', { placeholder: 'e.g. Hiccups', maxlength: 40, 'aria-label': 'Name of the symptom',
    oninput: () => { name = other.value.trim() || null; update(); } });
  const otherBox = h('div', { class: 'other-box', hidden: true },
    h('span', { class: 'label' }, 'Name of the symptom (just a word or two)'), other,
    h('p', { class: 'hint' }, 'Times or details go in the Note box below.'));
  const nameRow = chipRow([...names, OTHER], (o) => (o === OTHER ? otherOn : !otherOn && o === name), (o) => {
    if (o === OTHER) {
      otherOn = !otherOn;
      name = otherOn ? other.value.trim() || null : null;
    } else {
      otherOn = false;
      name = name === o ? null : o;
    }
    otherBox.hidden = !otherOn;
    if (otherOn) setTimeout(() => other.focus(), 50);
  });
  const sevBtns = [['minor', 'Minor'], ['major', 'Major']].map(([v, label]) => h('button', {
    type: 'button', class: `sev-btn ${v}`, 'aria-pressed': 'false',
    onclick: () => { severity = v; sevBtns.forEach((b, i) => b.setAttribute('aria-pressed', String(['minor', 'major'][i] === v))); update(); },
  }, label));
  const areaRow = chipRow(AREAS, (o) => o === area, (o) => { area = area === o ? '' : o; });
  const note = h('input', { placeholder: 'Times, what helped…', maxlength: 500, 'aria-label': 'Note' });
  const ago = h('select', { 'aria-label': 'When it started' },
    [[0, 'Just now'], [5, '5 min ago'], [15, '15 min ago'], [30, '30 min ago'], [60, '1 hour ago'], [120, '2 hours ago'], [240, '4 hours ago']]
      .map(([v, label]) => h('option', { value: v }, label)));
  const startBtn = h('button', { type: 'button', class: 'btn ghost block', disabled: true, onclick: () => save(null) }, '⏱ Start a timer');
  const justLog = h('button', { type: 'button', class: 'btn primary block big-log', disabled: true, onclick: () => save('none') }, 'Log it');
  const lengths = [1, 5, 15, 30, 60].map((m) => h('button', { type: 'button', class: 'chip-toggle', disabled: true, onclick: () => save(m) },
    m === 60 ? '1 hour' : `${m} min`));
  function update() {
    const ready = !!(name && severity);
    startBtn.disabled = !ready;
    justLog.disabled = !ready;
    lengths.forEach((b) => { b.disabled = !ready; });
  }
  async function save(duration) {
    const ok = await mutate('episodes', { method: 'POST', body: {
      name, severity, area, note: note.value, minutes_ago: Number(ago.value), by: S.name,
      duration_min: duration === 'none' ? null : duration, no_length: duration === 'none',
    } }, duration === 'none' ? `Logged ${name}` : duration ? `Logged ${name} (${duration === 60 ? '1 hour' : `${duration} min`})` : `Timing ${name}…`);
    if (ok) { close(); goHome(); if (isDizzyName(name)) checkBpHold(); }
  }
  const close = openSheet('Symptom', h('div', { class: 'form' },
    h('span', { class: 'label' }, 'What is it?'), nameRow, otherBox,
    h('span', { class: 'label' }, 'How bad?'), h('div', { class: 'sev-row' }, sevBtns),
    h('span', { class: 'label' }, 'Note (optional)'), note,
    justLog,
    h('details', { class: 'more' }, h('summary', {}, 'Where and when it started'),
      h('span', { class: 'label' }, 'Where (optional)'), areaRow,
      field('Started', ago)),
    h('div', { class: 'timer-box' },
      h('p', { class: 'hint center' }, 'Want to time it? Start a timer, or tap how long it lasted:'),
      startBtn,
      h('div', { class: 'chips center-chips' }, lengths)),
    episodesOn(localNow().date).length ? section('Today', h('div', { class: 'list' },
      [...episodesOn(localNow().date)].reverse().map((e) => h('div', { class: 'row' },
        h('div', { class: 'row-main' },
          h('div', { class: `row-title${e.severity === 'major' ? ' fever-text' : ''}` }, episodeLabel(e)),
          h('div', { class: 'row-sub' }, `${fmtTime(e.time)} · ${lengthText(e)}${e.note ? ` · ${e.note}` : ''}`)),
        h('button', { type: 'button', class: 'link', onclick: async () => {
          if (confirm(`Remove this ${e.name}?`) && await mutate(`episodes/${e.id}`, { method: 'DELETE' }, 'Removed')) close();
        } }, 'Remove'))))) : null));
}

// ---------- bowel movements ----------

// The 7-type stool scale doctors use, in plain words.
const STOOL = [
  [1, 'Hard lumps', 'Separate hard lumps, hard to pass'],
  [2, 'Lumpy', 'Sausage-shaped but lumpy'],
  [3, 'Cracked', 'Sausage with cracks on the surface'],
  [4, 'Smooth', 'Smooth and soft, like a sausage'],
  [5, 'Soft blobs', 'Soft blobs with clear edges'],
  [6, 'Mushy', 'Fluffy, mushy pieces'],
  [7, 'Watery', 'Watery, no solid pieces'],
];
const stoolGroup = (t) => (t == null ? '' : t <= 2 ? 'hard' : t <= 5 ? 'normal' : 'loose');
const bowelOn = (day) => (S.state.bowel || []).filter((b) => b.date === day).sort(byWhen);
const bowelText = (b) => [b.type ? `Type ${b.type} (${STOOL[b.type - 1][1].toLowerCase()})` : 'Bowel movement',
  b.amount, b.strain ? 'straining' : '', b.black ? 'BLACK/TARRY' : '', b.blood ? 'BLOOD' : ''].filter(Boolean).join(', ');

// Days since the last bowel movement (null if none logged in the last 60 days).
function daysSinceBowel(now) {
  const last = [...(S.state.bowel || [])].sort(byWhen).at(-1);
  return last ? Math.round((Date.parse(now.date) - Date.parse(last.date)) / 864e5) : null;
}

function openBowelSheet() {
  const now = localNow();
  let type = null, amount = '';
  const typeBtns = STOOL.map(([n, label, desc]) => h('button', {
    type: 'button', class: `stool-btn ${stoolGroup(n)}`, 'aria-pressed': 'false', 'aria-label': `Type ${n}: ${desc}`,
    onclick: () => { type = type === n ? null : n; typeBtns.forEach((b, i) => b.setAttribute('aria-pressed', String(i + 1 === type))); },
  }, h('strong', {}, String(n)), h('span', {}, label)));
  const amountBtns = ['small', 'medium', 'large'].map((a) => h('button', {
    type: 'button', class: 'chip-toggle', 'aria-pressed': 'false',
    onclick: () => { amount = amount === a ? '' : a; amountBtns.forEach((b) => b.setAttribute('aria-pressed', String(b.textContent.toLowerCase() === amount))); },
  }, a[0].toUpperCase() + a.slice(1)));
  const strain = h('input', { type: 'checkbox' });
  const blood = h('input', { type: 'checkbox' });
  const black = h('input', { type: 'checkbox' });
  const note = h('input', { placeholder: 'Note (optional)', maxlength: 500 });
  const dateIn = h('input', { type: 'date', value: now.date, max: now.date });
  const timeIn = h('input', { type: 'time', value: now.time });
  const today = bowelOn(now.date);

  const form = h('form', { class: 'form', onsubmit: async (e) => {
    e.preventDefault();
    const ok = await mutate('bowel', { method: 'POST', body: {
      type, amount, strain: strain.checked, blood: blood.checked, black: black.checked, note: note.value,
      date: dateIn.value, time: timeIn.value, by: S.name,
    } }, blood.checked || black.checked ? null : amount === 'large' ? '💩 Whoa, a big one! Logged' : 'Bowel movement logged');
    if (!ok) return;
    close();
    goHome();
    if (blood.checked || black.checked) {
      showUrgent(black.checked ? 'Black or tarry stool' : 'Blood in the stool', [
        black.checked ? 'Black, tarry stool can be a sign of bleeding inside the gut.' : 'Blood in the stool can come from bleeding, which matters more when platelet counts are low.',
        'Tell the care team today. Call right away if there’s a lot of blood, or with dizziness, fainting or shortness of breath.',
      ]);
    }
  } },
  h('span', { class: 'label' }, 'What was it like?'),
  h('div', { class: 'stool-grid' }, typeBtns),
  h('p', { class: 'hint' }, '1–2 hard (constipated) · 3–5 normal · 6–7 loose (diarrhea). Optional.'),
  h('span', { class: 'label' }, 'Amount'), h('div', { class: 'chips' }, amountBtns),
  h('label', { class: 'check' }, strain, 'Straining or pain'),
  h('fieldset', { class: 'fieldset warn-box' }, h('legend', { class: 'label' }, 'Tell the care team'),
    h('label', { class: 'check' }, blood, 'Blood seen'),
    h('label', { class: 'check' }, black, 'Black or tarry')),
  note,
  h('details', { class: 'more' }, h('summary', {}, 'This was earlier'),
    h('div', { class: 'grid2' }, field('Date', dateIn), field('Time', timeIn))),
  h('button', { class: 'btn primary block', type: 'submit' }, 'Save'),
  today.length ? section('Today', h('div', { class: 'list' }, [...today].reverse().map((b) => h('div', { class: 'row' },
    h('div', { class: 'row-main' },
      h('div', { class: `row-title${b.blood || b.black ? ' fever-text' : ''}` }, bowelText(b)),
      h('div', { class: 'row-sub' }, [fmtTime(b.time), b.note, b.created_by].filter(Boolean).join(' · '))),
    h('button', { type: 'button', class: 'link', onclick: async () => {
      if (confirm('Remove this entry?') && await mutate(`bowel/${b.id}`, { method: 'DELETE' }, 'Removed')) close();
    } }, 'Remove'))))) : null);
  const close = openSheet('Bowel movement', form);
}

// ---------- temperature & urgent alerts ----------

const feverF = () => S.state.feverF || 100.4;
// Temperatures are stored in °F; shown and entered in the household's chosen unit (°C by default).
const useC = () => (S.state.tempUnit || 'C') === 'C';
const tempUnit = () => (useC() ? '°C' : '°F');
const toUnit = (f) => (useC() ? Math.round(((f - 32) * 5 / 9) * 10) / 10 : f);
const fmtTemp = (f) => `${toUnit(f).toFixed(1)}${tempUnit()}`;
const tempsOn = (day) => (S.state.temps || []).filter((t) => t.date === day).sort(byWhen);

function openTempSheet() {
  const now = localNow();
  const tempIn = h('input', { type: 'number', inputmode: 'decimal', step: 0.1, min: 34, max: 108, placeholder: useC() ? '37.0' : '98.6', class: 'temp-input', 'aria-label': 'Temperature' });
  const chills = h('input', { type: 'checkbox' });
  const note = h('input', { placeholder: 'Note (optional)', maxlength: 500 });
  const dateIn = h('input', { type: 'date', value: now.date, max: now.date });
  const timeIn = h('input', { type: 'time', value: now.time });
  const today = tempsOn(now.date);

  const form = h('form', { class: 'form', onsubmit: async (e) => {
    e.preventDefault();
    if (!tempIn.value) return toast('Enter the temperature.', true);
    try {
      const r = await api('temp', { method: 'POST', body: {
        temp: Number(tempIn.value), chills: chills.checked, note: note.value, date: dateIn.value, time: timeIn.value, by: S.name,
      } });
      if (r.queued) {
        const v = Number(tempIn.value), f = v >= 34 && v <= 43 ? v * 9 / 5 + 32 : v;
        Object.assign(r, { temp_f: Math.round(f * 10) / 10, fever: f >= feverF() });
      }
      close();
      await refresh();
      goHome();
      if (r.queued && !(r.fever || chills.checked)) toast(QUEUED_MSG);
      else if (r.fever || chills.checked) {
        showUrgent(r.fever ? `Temperature ${fmtTemp(r.temp_f)}` : 'Shaking chills', r.fever
          ? [`${fmtTemp(r.temp_f)} is at or above the fever level of ${fmtTemp(feverF())}.`, 'During treatment a fever can be the only sign of an infection, and infections can get serious quickly.']
          : ['Shaking chills can be a sign of infection even when the temperature is normal.']);
      } else {
        toast(`Saved ${fmtTemp(r.temp_f)}`);
        if (soundsOn()) sfx.tick();
      }
    } catch (err) {
      toast(err.message, true);
    }
  } },
  h('div', { class: 'temp-row' }, tempIn, h('span', { class: 'temp-unit' }, tempUnit())),
  h('p', { class: 'hint center' }, `${useC() ? '°F' : '°C'} works too. Call the care team at ${fmtTemp(feverF())} or higher.`),
  h('label', { class: 'check' }, chills, 'Shaking chills'),
  note,
  h('details', { class: 'more' }, h('summary', {}, 'This was earlier'),
    h('div', { class: 'grid2' }, field('Date', dateIn), field('Time', timeIn))),
  h('button', { class: 'btn primary block', type: 'submit' }, 'Save'),
  today.length ? section('Today', h('div', { class: 'list' }, [...today].reverse().map((t) => h('div', { class: 'row' },
    h('div', { class: 'row-main' },
      h('div', { class: `row-title${t.temp_f >= feverF() ? ' fever-text' : ''}` }, `${fmtTemp(t.temp_f)}`, t.chills ? h('span', { class: 'dose' }, ' · chills') : null),
      h('div', { class: 'row-sub' }, [fmtTime(t.time), t.note, t.created_by].filter(Boolean).join(' · '))),
    h('button', { type: 'button', class: 'link', onclick: async () => {
      if (await mutate(`temp/${t.id}`, { method: 'DELETE' }, 'Removed')) close();
    } }, 'Remove'))))) : null);
  const close = openSheet('Temperature', form);
  setTimeout(() => tempIn.focus(), 300);
}

// ---------- blood pressure, heart rate, oxygen ----------

const vitalsOn = (day) => (S.state.vitals || []).filter((v) => v.date === day).sort(byWhen);
// "BP 124/78 · HR 72 · O₂ 97%"
const vitalsText = (v) => [v.systolic != null ? `BP ${v.systolic}/${v.diastolic}` : null,
  v.pulse != null ? `HR ${v.pulse}` : null, v.spo2 != null ? `O₂ ${v.spo2}%` : null].filter(Boolean).join(' · ');
// Readings well outside the usual range, worth measuring again and maybe a call.
function vitalWarnings(v) {
  const w = [];
  if (v.systolic != null && (v.systolic >= 180 || v.diastolic >= 120)) w.push(`Very high blood pressure (${v.systolic}/${v.diastolic})`);
  else if (v.systolic != null && v.systolic < 90) w.push(`Low blood pressure (${v.systolic}/${v.diastolic})`);
  if (v.pulse != null && v.pulse > 120) w.push(`Fast heart rate (${v.pulse})`);
  else if (v.pulse != null && v.pulse < 50) w.push(`Slow heart rate (${v.pulse})`);
  if (v.spo2 != null && v.spo2 < 92) w.push(`Low oxygen (${v.spo2}%)`);
  return w;
}

function openVitalsSheet() {
  const now = localNow();
  const num = (label, ph, min, max, cls = '') => h('input', { type: 'number', inputmode: 'numeric', min, max, step: 1, placeholder: ph, 'aria-label': label, class: cls });
  const sys = num('Blood pressure, top number', '120', 50, 300, 'bp-input');
  const dia = num('Blood pressure, bottom number', '80', 20, 200, 'bp-input');
  const pulse = num('Heart rate', '72', 20, 250);
  const spo2 = num('Oxygen level', '97', 50, 100);
  const note = h('input', { placeholder: 'Note (optional), e.g. after a walk', maxlength: 500 });
  const dateIn = h('input', { type: 'date', value: now.date, max: now.date });
  const timeIn = h('input', { type: 'time', value: now.time });
  const today = vitalsOn(now.date);

  const form = h('form', { class: 'form', onsubmit: async (e) => {
    e.preventDefault();
    const reading = {
      systolic: sys.value === '' ? null : Number(sys.value), diastolic: dia.value === '' ? null : Number(dia.value),
      pulse: pulse.value === '' ? null : Number(pulse.value), spo2: spo2.value === '' ? null : Number(spo2.value),
    };
    if (reading.systolic == null && reading.diastolic == null && reading.pulse == null && reading.spo2 == null) return toast('Enter at least one reading.', true);
    if (!(await mutate('vitals', { method: 'POST', body: { ...reading, note: note.value, date: dateIn.value, time: timeIn.value, by: S.name } },
      `Saved ${vitalsText(reading)}`))) return;
    close();
    goHome();
    const lowFor = reading.systolic == null ? [] : bpMeds().filter((m) => reading.systolic < m.bp_hold_below);
    if (lowFor.length && dateIn.value === localNow().date) {
      if (checkBpHold()) return;
      if (!dizzyOn(dateIn.value)) {
        const done = openSheet('Dizzy or lightheaded?', h('div', { class: 'form' },
          h('p', { class: 'urgent-what' }, `Top number ${reading.systolic} is under ${Math.max(...lowFor.map((m) => m.bp_hold_below))}.`),
          h('p', {}, `Dizzy or lightheaded right now? If so, ${lowFor.map((m) => m.name).join(' and ')} should be held and the care team called.`),
          h('button', { type: 'button', class: 'btn danger-fill block', onclick: async () => {
            done();
            if (await mutate('episodes', { method: 'POST', body: { name: 'Dizziness', severity: 'minor', no_length: true, note: `BP ${reading.systolic}/${reading.diastolic}`, by: S.name } })) {
              S.bpShown?.delete(localNow().date);
              checkBpHold();
            }
          } }, 'Yes, dizzy or lightheaded'),
          h('button', { type: 'button', class: 'btn ghost block', onclick: () => { done(); toast('OK. If dizziness starts later, log it and Care will check again.'); } }, 'No')));
        return;
      }
    }
    const warn = vitalWarnings(reading);
    if (warn.length) {
      const done = openSheet('Check this reading', h('div', { class: 'form' },
        warn.map((w) => h('p', { class: 'urgent-what' }, w)),
        h('p', {}, 'Sit and rest for 5 minutes, then measure again. If it’s still like this, call the care team.'),
        h('p', {}, h('strong', {}, 'Call 911 for chest pain, trouble breathing, fainting or sudden weakness.')),
        h('button', { type: 'button', class: 'btn primary block', onclick: () => { done(); openVitalsSheet(); } }, 'Measure again'),
        h('button', { type: 'button', class: 'btn ghost block', onclick: () => { done(); openWhenToCall(); } }, 'When to call the care team')));
    }
  } },
  h('span', { class: 'label' }, 'Blood pressure'),
  h('div', { class: 'bp-row' }, sys, h('span', { class: 'bp-slash' }, '/'), dia),
  h('p', { class: 'hint center' }, 'Top number / bottom number, e.g. 120 / 80'),
  h('div', { class: 'grid2' }, field('Heart rate (beats a minute)', pulse), field('Oxygen % (if you have a finger clip)', spo2)),
  h('p', { class: 'hint' }, 'Fill in just the ones you measured.'),
  note,
  h('details', { class: 'more' }, h('summary', {}, 'This was earlier'),
    h('div', { class: 'grid2' }, field('Date', dateIn), field('Time', timeIn))),
  h('button', { class: 'btn primary block', type: 'submit' }, 'Save'),
  today.length ? section('Today', h('div', { class: 'list' }, [...today].reverse().map((v) => h('div', { class: 'row' },
    h('div', { class: 'row-main' },
      h('div', { class: `row-title${vitalWarnings(v).length ? ' fever-text' : ''}` }, vitalsText(v)),
      h('div', { class: 'row-sub' }, [fmtTime(v.time), v.note, v.created_by].filter(Boolean).join(' · '))),
    h('button', { type: 'button', class: 'link', onclick: async () => {
      if (await mutate(`vitals/${v.id}`, { method: 'DELETE' }, 'Removed')) close();
    } }, 'Remove'))))) : null);
  const close = openSheet('Blood pressure & heart rate', form);
  setTimeout(() => sys.focus(), 300);
}

// ---------- weight ----------

// Stored in kg; shown in kg or lb, chosen on the weight screen and remembered on this phone.
const weightUnit = () => store.get('weightUnit') || (useC() ? 'kg' : 'lb');
const toWeightUnit = (kg) => (weightUnit() === 'lb' ? kg * 2.20462 : kg);
const fmtWeight = (kg) => `${toWeightUnit(kg).toFixed(1)} ${weightUnit()}`;
const weightsOn = (day) => (S.state.weights || []).filter((w) => w.date === day).sort(byWhen);
// "down 1.2 kg (2%)"
function weightChange(fromKg, toKg) {
  const d = toWeightUnit(toKg) - toWeightUnit(fromKg);
  if (Math.abs(d) < 0.05) return 'no change';
  return `${d < 0 ? 'down' : 'up'} ${Math.abs(d).toFixed(1)} ${weightUnit()} (${Math.abs(Math.round(((toKg - fromKg) / fromKg) * 1000) / 10)}%)`;
}

function openWeightSheet() {
  const now = localNow();
  const last = [...(S.state.weights || [])].sort(byWhen).at(-1);
  const input = h('input', { type: 'number', inputmode: 'decimal', step: 0.1, min: 20, max: 660, class: 'temp-input', 'aria-label': 'Weight',
    placeholder: last ? toWeightUnit(last.kg).toFixed(1) : weightUnit() === 'lb' ? '140.0' : '64.0' });
  const unitBtns = ['kg', 'lb'].map((u) => h('button', { type: 'button', 'aria-pressed': String(weightUnit() === u), onclick: () => {
    store.set('weightUnit', u);
    unitBtns.forEach((b, i) => b.setAttribute('aria-pressed', String(['kg', 'lb'][i] === u)));
    if (last) input.placeholder = toWeightUnit(last.kg).toFixed(1);
  } }, u));
  const note = h('input', { placeholder: 'Note (optional), e.g. with clothes on', maxlength: 500 });
  const dateIn = h('input', { type: 'date', value: now.date, max: now.date });
  const timeIn = h('input', { type: 'time', value: now.time });
  const today = weightsOn(now.date);

  const form = h('form', { class: 'form', onsubmit: async (e) => {
    e.preventDefault();
    if (!input.value) return toast('Enter the weight.', true);
    if (await mutate('weight', { method: 'POST', body: {
      weight: Number(input.value), unit: weightUnit(), note: note.value, date: dateIn.value, time: timeIn.value, by: S.name,
    } }, `Saved ${Number(input.value).toFixed(1)} ${weightUnit()}`)) { close(); goHome(); }
  } },
  h('div', { class: 'temp-row' }, input, h('div', { class: 'segmented two weight-unit', role: 'group', 'aria-label': 'Unit' }, unitBtns)),
  last ? h('p', { class: 'hint center' }, `Last: ${fmtWeight(last.kg)}, ${whenLabel(last.date, last.time, now)}`) : null,
  h('p', { class: 'hint center' }, 'Best at the same time each day, e.g. in the morning before breakfast.'),
  note,
  h('details', { class: 'more' }, h('summary', {}, 'This was earlier'),
    h('div', { class: 'grid2' }, field('Date', dateIn), field('Time', timeIn))),
  h('button', { class: 'btn primary block', type: 'submit' }, 'Save'),
  today.length ? section('Today', h('div', { class: 'list' }, [...today].reverse().map((w) => h('div', { class: 'row' },
    h('div', { class: 'row-main' },
      h('div', { class: 'row-title' }, fmtWeight(w.kg)),
      h('div', { class: 'row-sub' }, [fmtTime(w.time), w.note, w.created_by].filter(Boolean).join(' · '))),
    h('button', { type: 'button', class: 'link', onclick: async () => {
      if (await mutate(`weight/${w.id}`, { method: 'DELETE' }, 'Removed')) close();
    } }, 'Remove'))))) : null);
  const close = openSheet('Weight', form);
  setTimeout(() => input.focus(), 300);
}

// ---------- SOS ----------
// A big red button at the top of Today, turned on per phone in Settings. One tap starts the call and sends an alert
// to the phones with "SOS alerts" on. The alert repeats every minute until someone taps "I'm on it".
const sosShown = () => store.get('sos_button') === 'on';
const sosContact = () => (S.state?.sosContact?.phone ? S.state.sosContact : null);
const clockAt = (iso) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const minsAgo = (iso) => { const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60e3)); return m < 1 ? 'just now' : `${m} min ago`; };

function sosButton() {
  const c = sosContact();
  if (!sosShown() || !c) return null;
  // The link itself starts the call; the tap also sends the alert.
  return h('a', { class: 'sos-btn', href: telHref(c.phone), onclick: () => pressSos(false) },
    h('span', { class: 'sos-main' }, `🆘 Call ${c.name}`),
    h('span', { class: 'sos-sub' }, `One tap. ${c.name} gets an alert right away.`));
}

// On the other phones: a red banner while an SOS is waiting for an answer.
function sosBanner() {
  const s = S.state?.sos;
  if (!s || s.acked_at || s.ended_at || sosShown()) return null;
  return h('button', { type: 'button', class: 'sos-banner', onclick: () => openSosAlert(s.id) },
    h('strong', {}, `${s.test ? '🧪 Practice SOS' : '🆘 SOS'} from ${s.by || 'someone'} at ${clockAt(s.started_at)}`),
    h('span', {}, 'Tap to see where, and to say you’re on it →'));
}

// The person who needs help: a calm screen that says the alert went, and when someone answers.
function pressSos(test) {
  const c = sosContact();
  if (!c) return;
  let id = null, done = false;
  const status = h('p', { class: 'sos-status', 'aria-live': 'polite' }, `Telling ${c.name}…`);
  const body = h('div', { class: 'form sos-screen' },
    test ? h('p', { class: 'hint' }, 'Practice: no phone call is made, and the alert says “Practice”. It repeats up to 3 times.') : null,
    status,
    h('a', { class: 'btn danger-fill block', href: telHref(c.phone) }, `📞 Call ${c.name}${test ? '' : ' again'}`, h('span', {}, c.phone)),
    h('a', { class: 'btn danger-ghost block', href: 'tel:911' }, 'Emergency? Call 911'),
    h('button', { type: 'button', class: 'btn ghost block', onclick: async () => {
      done = true;
      if (id) { try { await api('sosend', { method: 'POST', body: { id, by: S.name } }); } catch { /* it stops by itself after an hour */ } }
      close();
      toast(test ? 'Practice finished' : 'Alert cancelled');
      refresh();
    } }, test ? 'Finish the practice' : 'I’m OK now: cancel the alert'));
  const close = openSheet(test ? 'Practice SOS' : 'Help is on the way', body);
  const alive = () => body.isConnected && !done;
  const shareLocation = () => {
    if (!c.location || !navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      (p) => api('sosloc', { method: 'POST', body: { id, lat: p.coords.latitude, lon: p.coords.longitude, accuracy: p.coords.accuracy } }).catch(() => {}),
      () => {}, { enableHighAccuracy: true, timeout: 20e3, maximumAge: 60e3 });
  };
  const poll = async () => {
    if (!alive()) return;
    try {
      const { sos } = await api(`sos?id=${id}`);
      if (sos?.acked_at) {
        status.textContent = `✓ ${sos.acked_by || c.name} got your message and is on the way to help.`;
        status.classList.add('ok');
        return;
      }
    } catch { /* keep trying */ }
    setTimeout(poll, 8e3);
  };
  const send = async () => {
    if (!alive()) return;
    try {
      const r = await api('sos', { method: 'POST', body: { by: S.name, test } });
      id = r.id;
      status.textContent = r.sent
        ? `✓ ${c.name} has been told. The alert repeats every minute until ${c.name} answers.`
        : `${c.name}’s phone isn’t set up to get alerts. Call ${c.name}.`;
      shareLocation();
      poll();
    } catch {
      status.textContent = 'No internet right now, so the alert hasn’t gone yet. The phone call still works. Trying again…';
      setTimeout(send, 10e3);
    }
  };
  send();
}

// The person answering: who, when, where, and "I'm on it" to stop the alerts.
async function openSosAlert(id) {
  let s;
  try { ({ sos: s } = await api(`sos?id=${id}`)); } catch (e) { return toast(e.message, true); }
  if (!s) return toast('That SOS is no longer there.');
  const who = s.by || 'Someone';
  const c = sosContact();
  const open = !s.acked_at && !s.ended_at;
  const close = openSheet(s.test ? 'Practice SOS' : `SOS from ${who}`, h('div', { class: 'form sos-screen' },
    h('p', { class: 'sos-status' }, `${s.test ? '🧪 Practice: ' : '🆘 '}${who} pressed SOS at ${clockAt(s.started_at)} (${minsAgo(s.started_at)}).`),
    s.ended_at ? h('p', { class: 'ok-text' }, `✓ ${who} pressed “I’m OK” at ${clockAt(s.ended_at)}.`)
      : s.acked_at ? h('p', { class: 'ok-text' }, `✓ ${s.acked_by || 'Someone'} answered at ${clockAt(s.acked_at)}.`) : null,
    open ? h('button', { type: 'button', class: 'btn primary block sos-ack', onclick: async () => {
      try { await api('sosack', { method: 'POST', body: { id: s.id, by: S.name } }); } catch (e) { return toast(e.message, true); }
      close();
      toast(`${who} will see that you’re on it`);
      refresh();
    } }, '✋ I’m on it: stop the alerts') : null,
    c?.back ? h('a', { class: 'btn danger-fill block', href: telHref(c.back) }, `📞 Call ${who}`, h('span', {}, c.back)) : null,
    s.lat != null
      ? h('a', { class: 'btn ghost block', href: `https://maps.apple.com/?ll=${s.lat},${s.lon}&q=SOS`, target: '_blank', rel: 'noopener' },
        `📍 Show where ${who} is${s.accuracy ? ` (within about ${s.accuracy} m)` : ''}`)
      : h('p', { class: 'muted' }, c?.location ? 'No location yet. The phone may still be finding it, or location is turned off.' : 'Location sharing is off.')));
}

// Settings: who to call (shared by every phone), and whether this phone shows the button.
function sosSettings() {
  const c = S.state.sosContact || { name: '', phone: '', back: '', location: true };
  const nameIn = h('input', { value: c.name || '', placeholder: 'Name', autocomplete: 'off', maxlength: 40 });
  const phoneIn = h('input', { type: 'tel', value: c.phone || '', placeholder: 'Phone number', maxlength: 30 });
  const backIn = h('input', { type: 'tel', value: c.back || '', placeholder: 'Phone number', maxlength: 30 });
  const locIn = h('input', { type: 'checkbox', checked: c.location !== false });
  const getters = (S.state.devices || []).filter((d) => d.sos);
  return section('SOS button', h('div', { class: 'card form' },
    h('p', {}, 'A big red button at the top of Today for the person who may need help. One tap calls the person below and sends an alert to their phone that repeats every minute until they tap “I’m on it”.'),
    field('Who to call', nameIn),
    field('Their phone number', phoneIn),
    field('Number to call back (optional)', backIn, 'The phone of the person pressing SOS, for a “Call” button in the alert.'),
    h('label', { class: 'check' }, locIn, h('span', {}, 'Send location with the alert',
      h('span', { class: 'hint block' }, 'Asks for location permission when you save, so it isn’t asked in the moment.'))),
    h('button', { type: 'button', class: 'btn primary block', onclick: async () => {
      const name = nameIn.value.trim(), phone = phoneIn.value.trim();
      if (phone && !name) return toast('Add the name of who to call.', true);
      // Ask for location now, straight from the tap, so the permission question doesn't come up during an SOS.
      if (phone && locIn.checked && navigator.geolocation) {
        navigator.geolocation.getCurrentPosition(() => {}, () => toast('Location is blocked for Care. Turn it on in the phone’s Settings → Privacy → Location Services.', true), { timeout: 30e3 });
      }
      if (await mutate('settings', { method: 'POST', body: { sos: { name, phone, back: backIn.value.trim(), location: locIn.checked } } }, phone ? 'SOS saved' : 'SOS number removed')) render();
    } }, 'Save'),
    h('label', { class: 'check' },
      h('input', { type: 'checkbox', checked: sosShown(), onchange: (e) => {
        store.set('sos_button', e.target.checked ? 'on' : null);
        toast(e.target.checked ? (sosContact() ? 'The SOS button is on Today' : 'Save a name and number above first') : 'SOS button hidden on this phone', e.target.checked && !sosContact());
      } }),
      h('span', {}, 'Show the SOS button on this phone', h('span', { class: 'hint block' }, 'Turn this on only on the phone of the person who may need help.'))),
    h('p', { class: 'hint' }, getters.length
      ? `SOS alerts go to: ${getters.map((d) => d.label || 'a device').join(', ')}.`
      : 'No phone has “SOS alerts” turned on yet. On the phone that should get them: Settings → Reminders on this device → SOS alerts. Until then, phones with Caregiver alerts get them.'),
    h('button', { type: 'button', class: 'btn ghost block', onclick: () => (sosContact() ? pressSos(true) : toast('Save a name and number first.', true)) }, 'Practise (no call is made)')));
}

// The "call now" screen for a fever or a warning sign, with one-tap phone numbers.
function showUrgent(what, reasons) {
  // Everyone in the circle of care marked "call for urgent problems", daytime number first.
  const calls = (S.state.contacts || []).filter((c) => c.urgent).flatMap((c, i) => [
    c.phone ? h('a', { class: `btn ${i ? 'danger-ghost' : 'danger-fill'} block`, href: telHref(c.phone) }, `Call ${c.name}`, h('span', {}, c.phone)) : null,
    c.phone2 ? h('a', { class: 'btn danger-ghost block', href: telHref(c.phone2) }, `${c.name}: after hours`, h('span', {}, c.phone2)) : null,
  ]).filter(Boolean);
  const close = openSheet('Call the care team now', h('div', { class: 'form urgent' },
    h('p', { class: 'urgent-what' }, what),
    reasons.map((t) => h('p', {}, t)),
    calls.length ? calls : h('button', { type: 'button', class: 'btn danger-fill block', onclick: () => { close(); openCircle(); } },
      'Add the care team’s phone numbers'),
    h('ul', { class: 'steps' },
      h('li', {}, 'Call now, even at night. Don’t wait until morning.'),
      h('li', {}, 'Don’t take Tylenol or other fever reducers until the care team says it’s OK.'),
      h('li', {}, 'If you can’t reach them, go to the emergency room and tell them about the cancer treatment.'),
      h('li', {}, h('strong', {}, 'For chest pain, trouble breathing or sudden weakness, call 911.'))),
    h('p', { class: 'hint' }, 'Phones with “Caregiver alerts” turned on get an alert about this too.')));
}

function openWhenToCall() {
  openSheet('When to call the care team', h('div', { class: 'form' },
    h('p', {}, h('strong', {}, 'Call right away, day or night, for:')),
    h('ul', { class: 'steps' },
      h('li', {}, `A temperature of ${fmtTemp(feverF())} or higher, or shaking chills`),
      WARNING_FLAGS.filter((f) => f !== 'Shaking chills').map((f) => h('li', {}, f)),
      h('li', {}, 'Vomiting or diarrhea that won’t stop, or not able to keep fluids down'),
      h('li', {}, 'Pain that is new, severe, or not helped by the usual pain medicine')),
    h('p', {}, h('strong', {}, 'Call 911 for chest pain, trouble breathing, sudden weakness or confusion.')),
    h('p', { class: 'hint' }, 'Based on guidance from the International Myeloma Foundation, the American Cancer Society and cancer centers. Your care team’s own instructions come first.')));
}

// ---------- daily symptom check-in ----------

const SCALE = ['None', 'Mild', 'Moderate', 'Severe', 'Very bad'];
const SYMPTOMS = [['fatigue', 'Tiredness'], ['dizzy', 'Dizzy or lightheaded'], ['breath', 'Short of breath'], ['nausea', 'Nausea'], ['numbness', 'Numbness or tingling (hands/feet)']];
const CHOICES = [
  ['appetite', 'Appetite', [['great', 'Very good'], ['good', 'Good'], ['ok', 'OK'], ['poor', 'Poor'], ['very_poor', 'Very poor']]],
  ['bowels', 'Bowels', [['normal', 'Normal'], ['constipated', 'Constipated'], ['diarrhea', 'Diarrhea'], ['none', 'No BM']]],
  ['sleep', 'Sleep', [['great', 'Very good'], ['good', 'Good'], ['ok', 'OK'], ['poor', 'Poor'], ['very_poor', 'Very poor']]],
  ['mood', 'Mood', [['great', 'Very good'], ['good', 'Good'], ['ok', 'OK'], ['low', 'Low'], ['very_low', 'Very low']]],
];
// The daily check-in, in groups of related questions.
const CHECKIN_GROUPS = [
  ['Energy, heart and breathing', ['fatigue', 'dizzy', 'breath']],
  ['Stomach and bowels', ['nausea', 'appetite', 'bowels']],
  ['Nerves and pain', ['numbness', 'areas']],
  ['Mood', ['mood']],
];
// Last night's sleep, 0–10, asked in the morning check-in (it replaces the older Very good–Very poor sleep question).
const sleepWord = (n) => (n >= 8 ? 'Slept well' : n >= 6 ? 'OK' : n >= 4 ? 'Poor' : 'Very poor');
const sleepLevel = (n) => (n >= 7 ? 0 : n >= 5 ? 1 : n >= 3 ? 2 : 3);
const AREAS = ['Lower back', 'Upper back', 'Neck', 'Ribs or chest', 'Hips', 'Legs', 'Arms', 'Shoulders', 'Head', 'Stomach'];
const WARNING_FLAGS = [
  'Back pain with leg weakness or numbness',
  'Swollen or painful leg',
  'Chest pain or sudden shortness of breath',
  'Shaking chills',
  'Unusual bleeding or bruising',
  'Confusion or extreme drowsiness',
];
const checkinsOn = (day) => (S.state.checkins || []).filter((c) => c.date === day).sort(byWhen);
// Three check-ins a day, so "great this morning, drained tonight" shows up.
const CHECKIN_PARTS = [['morning', '🌅', 'Morning'], ['afternoon', '☀️', 'Afternoon'], ['evening', '🌙', 'Evening']];
const checkinPart = (time) => (time < '12:00' ? 'morning' : time < '17:00' ? 'afternoon' : 'evening');
const PART_TIME = { morning: '09:00', afternoon: '14:00', evening: '19:00' };
const partName = (time) => CHECKIN_PARTS.find(([k]) => k === checkinPart(time))[2];
const choiceLabel = (key, val) => CHOICES.find(([k]) => k === key)?.[2].find(([v]) => v === val)?.[1] || val;

function openCheckinSheet(part) {
  const now = localNow();
  part ||= checkinPart(now.time);
  const today = checkinsOn(now.date);
  const prev = today.filter((c) => checkinPart(c.time) === part).at(-1); // this part's check-in, updated in place
  // A new one starts from the latest answers today, so it's quick: change only what's different.
  const start = prev || today.at(-1);
  const symptoms = { ...(start?.symptoms || {}) };
  // Sleep is about last night: only the morning check-in has it, and a new one starts blank.
  if (!prev) { delete symptoms.sleep_score; delete symptoms.sleep; }
  const areas = new Set(start?.areas || []);
  const time = prev ? prev.time : part === checkinPart(now.time) ? now.time : PART_TIME[part];
  const partPick = h('div', { class: 'segmented three checkin-part-pick' }, CHECKIN_PARTS.map(([k, icon, label]) => {
    const done = today.some((c) => checkinPart(c.time) === k);
    const future = PART_TIME[k] > now.time && k !== checkinPart(now.time);
    return h('button', { type: 'button', 'aria-pressed': String(k === part), disabled: future,
      onclick: () => { if (k !== part) { close(); openCheckinSheet(k); } } }, `${icon} ${label}${done ? ' ✓' : ''}`);
  }));
  const flags = new Set();

  const pickRow = (key, options, multi = false, cls = '') => {
    const btns = options.map(([val, label]) => h('button', {
      type: 'button', class: 'chip-toggle', 'aria-pressed': String(multi ? areas.has(val) : symptoms[key] === val),
      onclick: (e) => {
        if (multi) {
          areas.has(val) ? areas.delete(val) : areas.add(val);
          e.currentTarget.setAttribute('aria-pressed', String(areas.has(val)));
        } else {
          symptoms[key] = symptoms[key] === val ? undefined : val;
          btns.forEach((b, i) => b.setAttribute('aria-pressed', String(options[i][0] === symptoms[key])));
        }
      },
    }, label));
    return h('div', { class: `chips ${cls}` }, btns);
  };
  const note = h('textarea', { rows: 2, placeholder: 'Anything else? (optional)' }, prev?.note || '');

  const form = h('form', { class: 'form checkin', onsubmit: async (e) => {
    e.preventDefault();
    const ok = await mutate('checkin', { method: 'POST', body: {
      id: prev?.id, date: now.date, time, symptoms, areas: [...areas], flags: [...flags], note: note.value, by: S.name,
    } }, flags.size ? null : `${CHECKIN_PARTS.find(([k]) => k === part)[2]} check-in saved`);
    if (!ok) return;
    close();
    goHome();
    if (flags.size) showUrgent('Warning sign', [...flags].map((f) => `• ${f}`));
    else checkBpHold();
  } },
  partPick,
  part === 'morning' ? h('section', { class: 'checkin-group sleep-q' },
    h('h3', { class: 'checkin-group-title' }, '😴 Last night’s sleep'),
    h('div', { class: 'checkin-q' }, h('span', { class: 'label' }, 'How did you sleep? 0 = terrible, 10 = great'),
      pickRow('sleep_score', Array.from({ length: 11 }, (_, i) => [i, String(i)]), false, 'score11'),
      h('div', { class: 'score-ends' }, h('span', {}, 'Terrible'), h('span', {}, 'Great')))) : null,
  !prev && start ? h('p', { class: 'hint' }, `Filled in from the ${partName(start.time).toLowerCase()} check-in. Change anything that’s different now.`) : null,
  CHECKIN_GROUPS.map(([title, keys]) => h('section', { class: 'checkin-group' },
    h('h3', { class: 'checkin-group-title' }, title),
    keys.map((key) => {
      if (key === 'areas') return h('div', { class: 'checkin-q' }, h('span', { class: 'label' }, 'Where does it hurt?'), pickRow('areas', AREAS.map((a) => [a, a]), true));
      const sx = SYMPTOMS.find(([k]) => k === key);
      if (sx) return h('div', { class: 'checkin-q' }, h('span', { class: 'label' }, sx[1]), pickRow(key, SCALE.map((w, i) => [i, w]), false, 'scale'));
      const [, label, opts] = CHOICES.find(([k]) => k === key);
      return h('div', { class: 'checkin-q' }, h('span', { class: 'label' }, label), pickRow(key, opts, false, opts.length === 5 ? 'scale' : ''));
    }))),
  h('fieldset', { class: 'fieldset warn-box' }, h('legend', { class: 'label' }, 'Any of these? (call the care team)'),
    WARNING_FLAGS.map((f) => h('label', { class: 'check' },
      h('input', { type: 'checkbox', onchange: (e) => { e.target.checked ? flags.add(f) : flags.delete(f); } }), f))),
  note,
  h('button', { class: 'btn primary block', type: 'submit' }, 'Save check-in'));
  const partTitle = CHECKIN_PARTS.find(([k]) => k === part)[2];
  const close = openSheet(prev ? `Update the ${partTitle.toLowerCase()} check-in` : `${partTitle} check-in`, form);
}

// "Tiredness moderate, Numbness mild · Constipated · Hurts: Lower back, Neck"
function checkinSummary(c) {
  const parts = [];
  if (c.symptoms.sleep_score != null) parts.push(`Slept ${c.symptoms.sleep_score}/10`);
  const sx = SYMPTOMS.filter(([k]) => c.symptoms[k] > 0).map(([k, label]) => `${label.split(' (')[0]} ${SCALE[c.symptoms[k]].toLowerCase()}`);
  if (sx.length) parts.push(sx.join(', '));
  const ch = CHOICES.filter(([k]) => c.symptoms[k] && !['normal', 'good', 'great'].includes(c.symptoms[k]))
    .map(([k, label]) => (k === 'bowels' ? choiceLabel(k, c.symptoms[k]) : `${label} ${choiceLabel(k, c.symptoms[k]).toLowerCase()}`));
  if (ch.length) parts.push(ch.join(', '));
  if (c.areas.length) parts.push(`Hurts: ${c.areas.join(', ')}`);
  if (c.flags.length) parts.push(`⚠️ ${c.flags.join('; ')}`);
  return parts.join(' · ') || 'No symptoms';
}

// ---------- meds ----------

// Meds has two tabs: a plain list of today's medicines (quick to show a nurse or doctor), and Manage.
function viewMeds() {
  const mode = store.get('medsTab') || 'today';
  const switcher = h('div', { class: 'segmented three no-print', role: 'group', 'aria-label': 'Meds section' },
    [['today', 'Today’s list'], ['rules', 'How to take'], ['manage', 'Add & change']].map(([m, label]) => h('button', {
      type: 'button', 'aria-pressed': String(mode === m), onclick: () => { store.set('medsTab', m); render(); },
    }, label)));
  if (mode === 'today') return [header('Medications', null, h('button', { class: 'btn ghost small', onclick: () => printOrPdf(`Medicines ${localNow().date}`, medListText()) }, isIOS ? 'Print or PDF' : 'Print')), switcher, viewMedsToday()];
  if (mode === 'rules') return [header('Medications', null, h('button', { class: 'btn ghost small', onclick: () => printOrPdf(`How to take ${localNow().date}`, medListText()) }, isIOS ? 'Print or PDF' : 'Print')), switcher, viewMedsRules()];
  const [head, ...rest] = viewMedsManage();
  return [head, switcher, ...rest];
}

// The scientific name, when the medicine is listed under a brand ("Tylenol" → "Acetaminophen").
function scientificName(m) {
  const g = m.generic || medSearchNames(m.name)[0] || '';
  return g && !m.name.toLowerCase().includes(g.toLowerCase()) ? g[0].toUpperCase() + g.slice(1) : '';
}

function viewMedsToday() {
  const now = localNow();
  const meds = S.state.meds.filter((m) => m.active).sort(byName);
  const takenToday = (m) => S.state.logs.filter((l) => l.med_id === m.id && l.date === now.date && l.status === 'taken')
    .sort((a, b) => doseTime(a).localeCompare(doseTime(b)));
  const nameCell = (m) => h('td', { class: 'mt-name' }, h('strong', {}, m.name),
    scientificName(m) ? h('span', { class: 'mt-sub' }, scientificName(m)) : null,
    m.instructions ? h('span', { class: 'mt-sub' }, m.instructions) : null);
  const doseCell = (m) => h('td', {}, [m.dose, amountText(m.pills_per_dose ?? 1, m)].filter(Boolean).join(' · '));
  const takenLine = (logs, m) => (logs.length
    ? h('span', { class: 'mt-taken' }, `✓ ${logs.map((l) => fmtTime(doseTime(l)) + (pillsOf(l, m) !== (m.pills_per_dose ?? 1) ? ` (${amountText(pillsOf(l, m), m)})` : '')).join(', ')}`)
    : null);
  const table = (heads, rows) => h('table', { class: 'med-table' },
    h('thead', {}, h('tr', {}, heads.map((t) => h('th', {}, t)))), h('tbody', {}, rows));

  const scheduled = meds.filter((m) => !m.as_needed && m.kind !== 'clinic' && doseTimes(m, now.date).length);
  const prn = meds.filter((m) => (m.as_needed && m.kind !== 'clinic') || isAlsoPrn(m));
  const clinic = meds.filter((m) => m.kind === 'clinic' && (takenToday(m).length || (m.days.length && medOnDate(m, now.date))));
  const out = [h('div', { class: 'mt-title' }, h('strong', {}, `Medicines for ${who()}`), h('span', {}, fmtDate(now.date, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })))];

  if (scheduled.length) {
    out.push(section(`On a schedule today (${scheduled.length})`, h('div', { class: 'card mt-card' }, table(['Medicine', 'Dose', 'When'],
      scheduled.map((m) => h('tr', {}, nameCell(m), doseCell(m), h('td', {},
        doseTimes(m, now.date).map((t) => h('span', { class: 'mt-time' }, fmtTime(t), slotOf(m, t) ? ` (${packName(slotOf(m, t))} pack)` : m.chemo_before != null ? ` (${beforeText(Number(m.chemo_before))})` : '')),
        takenLine(takenToday(m), m))))))));
  }
  if (prn.length) {
    out.push(section(`As needed (${prn.length})`, h('div', { class: 'card mt-card' }, table(['Medicine', 'Dose', 'Limits · today'],
      prn.map((m) => {
        const limits = [m.prn_min_hours && `every ${fmtCount(Number(m.prn_min_hours))} h at most`, m.prn_max_day && `max ${fmtCount(Number(m.prn_max_day))}/day`].filter(Boolean).join(', ');
        const logs = takenToday(m);
        return h('tr', {}, nameCell(m), doseCell(m), h('td', {},
          limits ? h('span', { class: 'mt-time' }, limits) : null,
          takenLine(logs, m) || h('span', { class: 'mt-none' }, 'None today')));
      })))));
  }
  if (clinic.length) {
    out.push(section('Given at the clinic', h('div', { class: 'card mt-card' }, table(['Medicine', 'Dose', 'Today'],
      clinic.map((m) => h('tr', {}, nameCell(m), doseCell(m), h('td', {}, takenLine(takenToday(m), m) || h('span', { class: 'mt-none' }, 'Scheduled'))))))));
  }
  if (!scheduled.length && !prn.length && !clinic.length) out.push(empty('No medicines yet. Add them under “Add & change”.'));
  const resting = meds.filter((m) => (!m.as_needed || m.kind === 'clinic') && breakOn(m, now.date)
    && !(m.start_date && now.date < m.start_date) && !(m.end_date && now.date > m.end_date));
  if (resting.length) out.push(h('p', { class: 'muted small' }, `On a break today: ${resting.sort(byName).map((m) => `${m.name} (${backText(m, now.date)})`).join(', ')}`));
  const held = S.state.meds.filter((m) => !m.active && !isRemoved(m));
  if (held.length) out.push(h('p', { class: 'muted small' }, `On hold (not taking now): ${held.map((m) => m.name).sort().join(', ')}`));
  return out;
}

function viewMedsManage() {
  const meds = S.state.meds;
  const card = (m) => h('div', { class: `row tappable${m.active ? '' : ' paused'}`, role: 'button', tabindex: '0', onclick: () => openMedForm(m),
    onkeydown: (e) => { if (e.key === 'Enter') openMedForm(m); } },
    h('div', { class: 'row-main' },
      h('div', { class: 'row-title' }, h('span', { class: 'name-wrap' }, m.name, infoButton(m)), m.dose ? h('span', { class: 'dose' }, ` ${m.dose}`) : null,
        m.active ? null : h('span', { class: 'chip' }, isRemoved(m) ? 'Deleted' : 'On hold'),
        m.status === 'confirm' ? h('span', { class: 'chip confirm' }, 'Confirm') : null),
      h('div', { class: 'row-sub' }, scheduleText(m)),
      m.instructions ? h('div', { class: 'row-sub' }, m.instructions) : null,
      m.end_date ? h('div', { class: 'row-sub' }, `Until ${fmtDate(m.end_date, { month: 'short', day: 'numeric' })}`) : null,
      m.pills_left != null ? h('div', { class: `row-sub${needsRefill(m) ? ' late' : ''}` }, `${amountText(m.pills_left, m)} left${needsRefill(m) ? ' · refill soon' : ''}`) : null),
    h('span', { class: 'chev', 'aria-hidden': 'true' }, '›'));

  // Long lists read better in groups: each blister pack, then the rest, A–Z within each.
  const groups = [
    ...['BK', 'LU', 'SP', 'BD'].map((code) => [`${packName(code)} blister pack`, meds.filter((m) => inPack(m) && m.slots.includes(code))]),
    ['Other scheduled', meds.filter((m) => m.active && !m.as_needed && !inPack(m))],
    ['As needed', meds.filter((m) => m.active && m.as_needed && m.kind !== 'clinic')],
    ['Given at the clinic', meds.filter((m) => m.active && m.kind === 'clinic')],
    ['On hold', meds.filter((m) => !m.active && !isRemoved(m))],
  ].filter(([, list]) => list.length).map(([title, list]) => [title, list.sort(byName)]);
  const removed = meds.filter(isRemoved).sort(byName);

  return [
    header('Medications', null, h('button', { class: 'btn primary small', onclick: () => openMedForm() }, '+ Add')),
    h('button', { class: 'btn ghost block', onclick: () => openImport() }, 'Import from a CSV file'),
    meds.length ? groups.map(([title, list]) => section(`${title} (${list.length})`, h('div', { class: 'list' }, list.map(card))))
      : empty('Add each medication with its dose and the times it’s taken. Reminders go out at those times.',
        h('button', { class: 'btn primary', onclick: () => openMedForm() }, 'Add a medication')),
    removed.length ? h('details', { class: 'removed-meds' },
      h('summary', {}, `Deleted medicines (${removed.length})`),
      h('p', { class: 'hint' }, 'Kept so their logged doses stay in the history and report. Tap one and Save to put it back on the list.'),
      h('div', { class: 'list' }, removed.map(card))) : null,
  ];
}

// ---------- CSV import ----------

// Reads CSV text into objects keyed by the (lower-cased) header row. Handles quoted cells.
function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  text = text.replace(/^﻿/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const [head, ...data] = rows.filter((r) => r.some((x) => x.trim()));
  if (!head) return [];
  const keys = head.map((k) => k.trim().toLowerCase());
  return data.map((r) => Object.fromEntries(keys.map((k, i) => [k, (r[i] ?? '').trim()])));
}

const DAY_CODES = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };

// Turns one CSV row (see medications-example.csv for the columns) into a medication, plus notes for the preview.
function csvToMed(r) {
  const list = (s) => (s || '').split(/[;|]/).map((x) => x.trim()).filter(Boolean);
  const type = (r.schedule_type || '').toLowerCase();
  const times = list(r.times).filter((t) => /^\d{1,2}:\d{2}$/.test(t)).map((t) => t.padStart(5, '0'));
  const days = list(r.days_of_week).map((d) => DAY_CODES[d.slice(0, 3).toLowerCase()]).filter((d) => d != null);
  const clinic = type === 'clinic';
  const hold = type === 'on_hold' || /hold/i.test(r.status || '');
  const prn = type === 'prn';
  const noTime = !clinic && !prn && !hold && !times.length;
  const unitRaw = (r.dose_unit || '').toLowerCase();
  const mass = /^(mg|mcg|g|units?|iu)$/.test(unitRaw);
  const unit = /tab|cap|pill/.test(unitRaw) ? 'pill' : unitRaw === 'ml' ? 'mL' : /packet|sachet/.test(unitRaw) ? 'packet'
    : /capful/.test(unitRaw) ? 'capful' : /puff/.test(unitRaw) ? 'puff' : /patch/.test(unitRaw) ? 'patch' : /drop/.test(unitRaw) ? 'drop'
      : mass || /gel|ointment|cream|injection/.test((r.form || '').toLowerCase()) ? 'dose' : 'pill';
  const amount = parseFloat(r.dose_amount);
  const range = /\d\s*-\s*\d/.test(r.dose_amount || '');
  const inPack = /^y/i.test(r.in_blister_pack || '');
  const packSlots = list(r.blister_slot).map((s) => s.toUpperCase());
  const warnings = [];
  if (noTime) warnings.push('No time in the file, so it’s added as “log when taken”.');
  if (range && !mass) warnings.push(`Dose is a range (${r.dose_amount} ${r.dose_unit}); the usual amount is set to the lower number.`);
  if (/confirm/i.test(r.status || '')) warnings.push('Marked “confirm” in the file.');
  return {
    ext_id: r.id, name: r.name, generic: r.generic_name,
    dose: mass && r.dose_amount ? `${r.dose_amount} ${r.dose_unit}`
      : [r.strength, /tablet|capsule/i.test(r.form || '') || (r.name || '').toLowerCase().includes((r.form || '').toLowerCase()) ? '' : r.form].filter(Boolean).join(' '),
    instructions: r.instructions, about: r.purpose,
    notes: [r.notes, r.with_food && /^y/i.test(r.with_food) ? 'Take with food.' : '',
      r.route && !/oral/i.test(r.route) ? `Route: ${r.route}.` : ''].filter(Boolean).join(' '),
    as_needed: prn || clinic || noTime || (hold && !times.length),
    kind: clinic ? 'clinic' : 'regular',
    times: prn || clinic || noTime ? [] : times,
    slots: inPack && !prn ? times.map((_, i) => packSlots[i] || packSlots[0] || '') : [],
    days, interval_days: type === 'every_n_days' ? Number(r.interval_days) || 0 : 0,
    start_date: r.start_date || null, end_date: r.end_date || null,
    pills_per_dose: !mass && amount > 0 ? amount : 1, unit,
    status: hold ? 'hold' : /confirm/i.test(r.status || '') ? 'confirm' : 'active',
    prn_min_hours: r.prn_min_hours_between || null, prn_max_day: r.prn_max_per_day || null,
    warnings,
  };
}

// Finds the existing medication a row most likely is (same CSV id, or a close name), so it's updated, not duplicated.
function matchExisting(row, claimed) {
  const free = S.state.meds.filter((m) => !claimed.has(m.id));
  const byId = free.find((m) => m.ext_id && m.ext_id === row.ext_id);
  if (byId) return byId;
  const compact = (s) => (s || '').toLowerCase().replace(/[^a-z]/g, '');
  const theirs = [row.generic, row.name].map(compact).filter((s) => s.length >= 5);
  const close = (a, b) => a === b || (Math.min(a.length, b.length) >= 7 && (a.includes(b) || b.includes(a)))
    || (a.length >= 8 && editDistance(a, b) <= 2);
  const hits = free.filter((m) => [m.generic, m.name].map(compact).filter((s) => s.length >= 5).some((ours) => theirs.some((t) => close(ours, t))));
  return hits.find((m) => !!m.as_needed === !!row.as_needed) || hits[0] || null;
}

function openImport() {
  const fileIn = h('input', { type: 'file', accept: '.csv,text/csv,text/plain', class: 'file-input' });
  const body = h('div', { class: 'form' },
    h('p', {}, 'Choose a CSV file of medications, for example the list from the pharmacy. You’ll see everything before it’s saved.'),
    fileIn,
    h('p', { class: 'hint' }, 'Columns used: name, generic_name, strength, dose_amount, dose_unit, purpose, schedule_type, times, days_of_week, '
      + 'interval_days, start_date, end_date, in_blister_pack, blister_slot, status, instructions, notes and the prn limits.'));
  const close = openSheet('Import medications', body);
  fileIn.addEventListener('change', async () => {
    const file = fileIn.files[0];
    if (!file) return;
    const rows = parseCsv(await file.text());
    if (!rows.length || !('name' in rows[0])) return toast('That file doesn’t look like a medication list (no “name” column).', true);
    close();
    showImportPreview(rows.map(csvToMed).filter((m) => m.name));
  });
}

function showImportPreview(meds) {
  const claimed = new Set();
  const plan = meds.map((m) => {
    const match = matchExisting(m, claimed);
    if (match) claimed.add(match.id);
    return { m, target: match ? String(match.id) : 'new' };
  });
  const untouched = S.state.meds.filter((x) => !claimed.has(x.id));
  const counts = () => {
    const n = plan.filter((p) => p.target === 'new').length;
    const u = plan.filter((p) => /^\d+$/.test(p.target)).length;
    return `${n} new · ${u} update existing · ${plan.length - n - u} skipped`;
  };
  const summary = h('p', { class: 'muted' }, counts());
  const holdOthers = h('input', { type: 'checkbox' });

  const rows = plan.map((p) => {
    const m = p.m;
    const chips = [
      ...[...new Set(m.slots.filter(Boolean))].map((s) => h('span', { class: 'chip pack' }, `${packName(s)} pack`)),
      m.status === 'confirm' ? h('span', { class: 'chip confirm' }, 'Confirm') : null,
      m.status === 'hold' ? h('span', { class: 'chip' }, 'On hold') : null,
      m.kind === 'clinic' ? h('span', { class: 'chip' }, 'Clinic') : null,
    ];
    return h('div', { class: 'row import-row' },
      h('div', { class: 'row-main' },
        h('div', { class: 'row-title' }, m.name, m.dose ? h('span', { class: 'dose' }, ` ${m.dose}`) : null),
        h('div', { class: 'row-sub' }, scheduleText(m)),
        h('div', { class: 'chips' }, chips),
        m.warnings.map((w) => h('div', { class: 'row-sub late' }, w)),
        h('select', { class: 'import-target', 'aria-label': `What to do with ${m.name}`,
          onchange: (e) => { p.target = e.target.value; summary.textContent = counts(); } },
        h('option', { value: 'new', selected: p.target === 'new' }, 'Add as a new medication'),
        S.state.meds.map((x) => h('option', { value: String(x.id), selected: p.target === String(x.id) }, `Update “${x.name}” (keeps its history)`)),
        h('option', { value: 'skip' }, 'Skip'))));
  });

  const run = async () => {
    const chosen = plan.filter((p) => p.target !== 'skip');
    const targets = chosen.filter((p) => p.target !== 'new').map((p) => p.target);
    if (new Set(targets).size !== targets.length) return toast('Two rows are set to update the same medication. Change one of them.', true);
    const payload = chosen.map(({ m, target }) => {
      const { warnings, ...med } = m;
      const old = target === 'new' ? null : S.state.meds.find((x) => String(x.id) === target);
      return old ? { ...med, id: old.id, pills_left: old.pills_left, refill_at: old.refill_at, about: med.about || old.about } : med;
    });
    if (holdOthers.checked) {
      const used = new Set(targets);
      for (const x of untouched.filter((u) => !used.has(String(u.id)) && u.active)) {
        payload.push({ ...x, status: 'hold', active: false });
      }
    }
    try {
      const r = await api('import', { method: 'POST', body: { meds: payload } });
      close();
      await refresh();
      toast(`Imported ${r.count} medications`);
    } catch (e) {
      toast(e.message, true);
    }
  };

  const close = openSheet('Check before importing', h('div', { class: 'form' },
    summary,
    h('p', { class: 'hint' }, 'Rows that look like a medication you already have are set to update it, so its history is kept. Change any choice below.'),
    h('div', { class: 'list' }, rows),
    untouched.length ? h('label', { class: 'check' }, holdOthers,
      h('span', {}, `Put the ${untouched.length} medication${untouched.length === 1 ? '' : 's'} not in the file on hold`,
        h('span', { class: 'hint block' }, untouched.map((x) => x.name).join(', ')))) : null,
    h('button', { class: 'btn primary block', type: 'button', onclick: run }, 'Import')));
}

function field(label, input, hint) {
  return h('label', { class: 'field' }, h('span', { class: 'label' }, label), input, hint ? h('span', { class: 'hint' }, hint) : null);
}

function openSheet(title, content) {
  let close = () => { overlay.remove(); document.body.classList.remove('sheet-open'); };
  const overlay = h('div', { class: 'overlay', onclick: (e) => { if (e.target === overlay) close(); } },
    h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('div', { class: 'sheet-head' }, h('h2', {}, title), h('button', { class: 'icon-btn', 'aria-label': 'Close', onclick: () => close() }, '✕')),
      content));
  // Fit above the on-screen keyboard (iPhone keeps the page full height and slides the keyboard over it).
  const vv = window.visualViewport;
  const fit = () => {
    if (!vv || vv.scale > 1.05) return;
    overlay.style.top = `${vv.offsetTop}px`;
    overlay.style.height = `${vv.height}px`;
    overlay.style.bottom = 'auto';
  };
  vv?.addEventListener('resize', fit);
  vv?.addEventListener('scroll', fit);
  const closeSheet = close;
  close = () => { vv?.removeEventListener('resize', fit); vv?.removeEventListener('scroll', fit); closeSheet(); };
  fit();
  document.body.append(overlay);
  document.body.classList.add('sheet-open');
  return close;
}

// After picking up a refill: add what came in, or type how many are on hand now.
function openRefillSheet(m) {
  const many = unitWord(2, m);
  const numIn = (label) => h('input', { type: 'number', inputmode: 'decimal', min: 0, max: 100000, step: 'any', 'aria-label': label });
  const added = numIn('Amount picked up');
  const count = numIn('Amount on hand now');
  added.placeholder = 'e.g. 30';
  count.placeholder = String(fmtCount(Number(m.pills_left ?? 0)));
  const preview = h('p', { class: 'refill-new', 'aria-live': 'polite' });
  const newCount = () => (count.value !== '' ? Number(count.value)
    : added.value !== '' ? Number(m.pills_left ?? 0) + Number(added.value) : null);
  const update = () => {
    const n = newCount();
    preview.textContent = n != null && n >= 0 ? `New count: ${amountText(n, m)}` : '';
  };
  added.addEventListener('input', () => { count.value = ''; update(); });
  count.addEventListener('input', () => { added.value = ''; update(); });

  const form = h('form', { class: 'form', onsubmit: async (e) => {
    e.preventDefault();
    const n = newCount();
    if (n == null || !(n >= 0)) return toast('Enter how many came in, or how many are on hand.', true);
    if (await mutate(`refill/${m.id}`, { method: 'POST', body: { pills_left: n } }, `${m.name}: ${amountText(n, m)} on hand`)) { close(); goHome(); }
  } },
  h('p', { class: 'refill-now' }, `Now: ${amountText(Number(m.pills_left ?? 0), m)} left`,
    m.refill_at != null ? h('span', { class: 'muted' }, ` · reminder at ${amountText(Number(m.refill_at), m)}`) : null),
  field(`Picked up a refill? How many ${many} came`, added, 'Added to what’s left now.'),
  h('p', { class: 'refill-or' }, 'or'),
  field(`Count how many ${many} you have now`, count),
  preview,
  h('button', { class: 'btn primary block', type: 'submit' }, 'Save'),
  h('button', { type: 'button', class: 'btn ghost block', onclick: () => { close(); openMedForm(m); } }, 'Change the reminder level or other details'));
  const close = openSheet(`Refill ${m.name}`, form);
  setTimeout(() => added.focus(), 300);
}

function openMedForm(med) {
  const m = med || { name: '', dose: '', instructions: '', times: ['08:00'], days: [], as_needed: 0, pills_left: null, pills_per_dose: 1, refill_at: null, start_date: null, end_date: null, active: 1 };
  const days = new Set(m.days.length ? m.days : [0, 1, 2, 3, 4, 5, 6]);

  const timesBox = h('div', { class: 'times' });
  // The time the other medicines in a pack use (the most common one), e.g. Lunch → 12:00.
  const packTime = (code) => {
    const counts = {};
    for (const x of S.state.meds) {
      if (x.id === med?.id || !x.active || isRemoved(x)) continue;
      (x.slots || []).forEach((c, i) => { if (c === code) counts[x.times[i]] = [...(counts[x.times[i]] || []), x.name]; });
    }
    const best = Object.entries(counts).sort((a, b) => b[1].length - a[1].length)[0];
    return best ? { t: best[0], names: best[1] } : null;
  };
  const addTime = (value, slot = '') => {
    const timeIn = h('input', { type: 'time', class: 'time-input', value, required: true });
    const packNote = h('div', { class: 'limit-note warn pack-note', hidden: true });
    const checkPack = () => {
      const code = slotIn.value, p = code && packTime(code);
      packNote.hidden = !p || !timeIn.value || p.t === timeIn.value;
      if (packNote.hidden) return;
      packNote.replaceChildren(
        h('span', {}, `⚠️ The other medicines in the ${packName(code)} pack are at ${fmtTime(p.t)} (${p.names.slice(0, 3).join(', ')}${p.names.length > 3 ? ', …' : ''}). Use the same time so the pack is checked off together.`),
        h('button', { type: 'button', class: 'btn small primary', onclick: () => { timeIn.value = p.t; checkPack(); } }, `Use ${fmtTime(p.t)}`));
    };
    const slotIn = h('select', { class: 'slot-input', 'aria-label': 'Blister pack', onchange: checkPack },
        h('option', { value: '' }, 'Not in a pack'),
        Object.entries({ BK: 'Breakfast', LU: 'Lunch', SP: 'Supper', BD: 'Bedtime' }).map(([code, label]) =>
          h('option', { value: code, selected: slot === code }, `${label} pack`)),
        slot && !['BK', 'LU', 'SP', 'BD'].includes(slot) ? h('option', { value: slot, selected: true }, slot) : null);
    timeIn.addEventListener('change', checkPack);
    const row = h('div', { class: 'time-row-wrap' },
      h('div', { class: 'time-row' }, timeIn, slotIn,
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Remove time', onclick: () => row.remove() }, '✕')),
      packNote);
    timesBox.append(row);
    checkPack();
  };
  m.times.forEach((t, i) => addTime(t, (m.slots || [])[i] || ''));

  const dayChips = h('div', { class: 'chips' }, DAY_NAMES.map((name, i) => h('button', {
    type: 'button', class: 'chip-toggle', 'aria-pressed': String(days.has(i)),
    onclick: (e) => { days.has(i) ? days.delete(i) : days.add(i); e.currentTarget.setAttribute('aria-pressed', String(days.has(i))); },
  }, name)));

  const isChemoMed = m.chemo_before != null;
  const chemoSel = h('select', { 'aria-label': 'How long before chemo' },
    [[30, '30 minutes'], [45, '45 minutes'], [60, '1 hour'], [90, '1½ hours'], [120, '2 hours'], [0, 'At the start']].map(([v, label]) =>
      h('option', { value: String(v), selected: Number(m.chemo_before ?? 60) === v }, label)));
  const chemoBox = h('div', { class: 'grid2 chemo-when', hidden: !isChemoMed }, field('How long before', chemoSel));
  const regularBox = h('div', { class: 'schedule', hidden: isChemoMed });
  // "Before chemo" can be ticked on any medicine (not clinic ones); it replaces "as needed" and fixed times.
  const chemoChk = h('input', { type: 'checkbox', checked: isChemoMed, onchange: (e) => {
    const prn = form.elements.as_needed;
    if (e.target.checked && prn.checked) { prn.checked = false; prn.dispatchEvent(new Event('change')); }
    chemoBox.hidden = !e.target.checked;
    regularBox.hidden = e.target.checked;
  } });
  const chemoOption = h('div', { class: 'chemo-option', hidden: m.kind === 'clinic' },
    h('label', { class: 'check' }, chemoChk, h('span', {}, 'Before chemo appointments',
      h('span', { class: 'hint block' }, 'For premeds. The time comes from each appointment with “chemo” or “treatment” in its title, so it moves when the appointment does. To also use it at other times (e.g. Tylenol for fever), tick “Can also be taken as needed” below.'))),
    chemoBox);
  const scheduleBox = h('div', { class: 'schedule', hidden: !!m.as_needed || m.kind === 'clinic' }, regularBox);
  regularBox.append(
    h('span', { class: 'label' }, 'Times'), timesBox,
    h('button', { type: 'button', class: 'btn small ghost', onclick: () => addTime(timesBox.children.length ? '20:00' : '08:00') }, '+ Add a time'),
    h('span', { class: 'label' }, 'Days'), dayChips,
    field('Or every … days', h('input', { name: 'interval_days', type: 'number', inputmode: 'numeric', min: 0, max: 90,
      value: Number(m.interval_days) > 1 ? String(m.interval_days) : '', placeholder: 'e.g. 2 for every other day' }),
    'Counted from the start date (under “Refills and dates”). Leave blank to use the days above.'));
  const alsoChk = h('input', { type: 'checkbox', name: 'also_prn', checked: isAlsoPrn(m), onchange: () => {
    limitsBox.hidden = !(form.elements.as_needed.checked || alsoChk.checked) || form.elements.clinic.checked;
  } });
  const alsoOption = h('label', { class: 'check also-prn', hidden: !!m.as_needed || m.kind === 'clinic' }, alsoChk,
    h('span', {}, 'Can also be taken as needed (extra doses)',
      h('span', { class: 'hint block' }, 'Keeps its schedule or premed time, and also shows under As needed when you log a dose, so you don’t need a second copy. The limits below count every dose that day.')));
  const limitsBox = h('div', { class: 'grid2', hidden: !(m.as_needed || isAlsoPrn(m)) || m.kind === 'clinic' },
    field('Least hours between doses', h('input', { name: 'prn_min_hours', type: 'number', inputmode: 'decimal', min: 0, step: 'any', value: m.prn_min_hours ?? '' })),
    field('Most doses a day', h('input', { name: 'prn_max_day', type: 'number', inputmode: 'decimal', min: 0, step: 'any', value: m.prn_max_day ?? '' })));

  const val = (v) => (v == null ? '' : String(v));

  // Repeating cycle (e.g. 3 weeks on, 1 week off) and a one-time break.
  const PRESETS = [['', 'No repeating break'], ['21/7', '3 weeks on, 1 week off'], ['14/7', '2 weeks on, 1 week off'], ['7/7', '1 week on, 1 week off'], ['other', 'Other…']];
  const hasCycle = Number(m.cycle_on) > 0 && Number(m.cycle_off) > 0;
  const cur = hasCycle ? (PRESETS.some(([v]) => v === `${m.cycle_on}/${m.cycle_off}`) ? `${m.cycle_on}/${m.cycle_off}` : 'other') : '';
  const today = localNow().date;
  const preset = h('select', { 'aria-label': 'Repeating break' }, PRESETS.map(([v, label]) => h('option', { value: v, selected: v === cur }, label)));
  const onIn = h('input', { type: 'number', inputmode: 'numeric', min: 1, max: 180, value: hasCycle ? String(m.cycle_on) : '21' });
  const offIn = h('input', { type: 'number', inputmode: 'numeric', min: 1, max: 180, value: hasCycle ? String(m.cycle_off) : '7' });
  const otherBox = h('div', { class: 'grid2', hidden: cur !== 'other' }, field('Days taking it', onIn), field('Days off', offIn));
  const cycleStart = h('input', { type: 'date', value: m.cycle_start || m.start_date || today });
  const todayDayIn = h('input', { type: 'number', inputmode: 'numeric', min: 1, max: 360, placeholder: 'e.g. 5', oninput: () => {
    const n = Math.round(Number(todayDayIn.value));
    if (n >= 1) { cycleStart.value = addDays(today, -(n - 1)); showPreview(); drawPreview(); }
  } });
  cycleStart.addEventListener('input', () => { todayDayIn.value = ''; });
  const preview = h('p', { class: 'cycle-preview', 'aria-live': 'polite' });
  const cycleFields = h('div', { class: 'cycle-fields', hidden: !cur }, otherBox,
    field('Day 1 of a cycle', cycleStart, 'Any day 1 works, e.g. the day this cycle started. Care counts on and off from there.'),
    field('Or: today is day…', todayDayIn, 'Type today’s day number in the cycle and Care works out day 1.'), preview);
  const cycleVals = () => {
    if (!preset.value) return { on: 0, off: 0 };
    const [on, off] = preset.value === 'other' ? [Number(onIn.value), Number(offIn.value)] : preset.value.split('/').map(Number);
    return { on, off };
  };
  const showPreview = () => {
    const { on, off } = cycleVals();
    if (!(on > 0 && off > 0 && cycleStart.value)) { preview.textContent = ''; return; }
    const c = cycleDay({ cycle_on: on, cycle_off: off, cycle_start: cycleStart.value }, today);
    preview.textContent = c.onBreak ? `Today is day ${c.day} of ${c.len}: a break day. Back on ${fmtDate(c.backOn, { weekday: 'short', month: 'short', day: 'numeric' })}.`
      : `Today is day ${c.day} of ${c.len}: taking it. Next break starts ${fmtDate(addDays(today, on - c.day + 1), { weekday: 'short', month: 'short', day: 'numeric' })}.`;
  };
  preset.addEventListener('change', () => { otherBox.hidden = preset.value !== 'other'; cycleFields.hidden = !preset.value; showPreview(); });
  [onIn, offIn, cycleStart].forEach((i) => i.addEventListener('input', showPreview));
  showPreview();
  // Live calendar from what's entered in this form (before saving).
  const calWrap = h('div', { class: 'cal-preview' });
  let previewMonth = null;
  const drawPreview = () => {
    const f = form.elements;
    const { on, off } = cycleVals();
    const draft = {
      ...m, days: [...days], interval_days: Number(f.interval_days.value) || 0,
      start_date: f.start_date.value || null, end_date: f.end_date.value || null,
      cycle_on: on, cycle_off: off, cycle_start: cycleStart.value || null,
      break_from: breakFrom.value && breakTo.value ? breakFrom.value : null, break_to: breakFrom.value && breakTo.value ? breakTo.value : null,
      as_needed: f.as_needed.checked || f.clinic.checked ? 1 : 0, kind: f.clinic.checked ? 'clinic' : 'regular', active: f.status.value === 'hold' ? 0 : 1,
      chemo_before: chemoChk.checked && !f.as_needed.checked ? Number(chemoSel.value) : null,
    };
    calWrap.replaceChildren(medCalendar(draft, { month: previewMonth, onMonth: (mo) => { previewMonth = mo; } }));
  };
  const breakFrom = h('input', { type: 'date', value: val(m.break_from) });
  const breakTo = h('input', { type: 'date', value: val(m.break_to) });
  breakFrom.addEventListener('change', () => { if (breakFrom.value && (!breakTo.value || breakTo.value < breakFrom.value)) breakTo.value = addDays(breakFrom.value, 6); });
  const cycleBox = h('details', { class: 'more', open: hasCycle || !!m.break_from, hidden: !!m.as_needed && m.kind !== 'clinic' },
    h('summary', {}, 'Treatment cycle and breaks'),
    field('Repeating break', preset, 'For cancer medicines taken in cycles, e.g. 3 weeks on, then 1 week off.'),
    cycleFields,
    h('span', { class: 'label' }, 'One-time break'),
    h('div', { class: 'grid2' }, field('First day off', breakFrom), field('Last day off', breakTo)),
    h('div', { class: 'break-foot' },
      h('span', { class: 'hint' }, 'For a break the care team asks for. No reminders on these days.'),
      h('button', { type: 'button', class: 'link', onclick: () => { breakFrom.value = ''; breakTo.value = ''; drawPreview(); } }, 'Clear')),
    h('span', { class: 'label' }, 'Calendar preview'),
    calWrap);

  // How to take it: tap what applies. Common medicines get a suggestion from their label.
  const ruleSet = new Set(rulesOf(m));
  const ruleBtns = TAKE_RULES.map(([code, icon, short, long]) => h('button', { type: 'button', class: 'chip-toggle rule-toggle', title: long,
    'aria-pressed': String(ruleSet.has(code)), onclick: (e) => { ruleSet.has(code) ? ruleSet.delete(code) : ruleSet.add(code); e.currentTarget.setAttribute('aria-pressed', String(ruleSet.has(code))); hintRules(); } }, `${icon} ${short}`));
  const ruleHint = h('div', { class: 'rule-hint', hidden: true });
  const hintRules = () => {
    const f = form?.elements;
    const sug = f ? suggestRules(`${f.name.value} ${f.generic.value}`).filter((c) => !ruleSet.has(c)) : [];
    ruleHint.hidden = !sug.length;
    if (!sug.length) return;
    ruleHint.replaceChildren(h('span', {}, `Usual for this medicine: ${sug.map((c) => ruleOf(c)[2]).join(', ')}.`),
      h('button', { type: 'button', class: 'btn small ghost', onclick: () => { sug.forEach((c) => ruleSet.add(c)); ruleBtns.forEach((b, i) => b.setAttribute('aria-pressed', String(ruleSet.has(TAKE_RULES[i][0])))); hintRules(); } }, 'Add these'));
  };
  const ruleBox = h('details', { class: 'more rule-box', open: ruleSet.size > 0 || !med },
    h('summary', {}, 'How to take it'),
    h('p', { class: 'hint' }, 'Tap everything on the label or pharmacy sheet. These show under each dose and on Meds → How to take.'),
    ruleHint, h('div', { class: 'chips rule-chips-edit' }, ruleBtns));
  const spellBox = h('div', { class: 'limit-note warn spell-box', hidden: true });
  let spellOkFor = null; // a name the person chose to keep as typed
  const checkSpelling = async (name) => {
    if (!name || name === med?.name || name === spellOkFor) return true;
    // One we already know, spelled exactly (the built-in list forgives typos, so it can't vouch for spelling).
    if (medSearchNames(name).some((a) => new RegExp(`(^|[^a-z])${a.replace(/[^a-z ]/g, '')}([^a-z]|$)`, 'i').test(name))) return true;
    let r;
    try { r = await api(`drugcheck?name=${encodeURIComponent(name)}`); } catch { return true; }
    if (r.known !== false) return true;
    const paren = name.match(/\(.*?\)/)?.[0] || '';
    const cap = (w) => w.replace(/\b[a-z]/g, (c) => c.toUpperCase());
    spellBox.replaceChildren(
      h('strong', {}, `“${name}” isn’t in the drug databases.`),
      h('span', {}, r.suggestions.length ? 'Did you mean:' : 'Check the spelling against the label. Voice typing often gets drug names wrong.'),
      ...r.suggestions.map((sug) => h('button', { type: 'button', class: 'btn small primary', onclick: () => {
        form.elements.name.value = `${cap(sug)}${paren ? ` ${paren}` : ''}`;
        form.elements.name.dispatchEvent(new Event('change'));
        spellBox.hidden = true;
      } }, `${cap(sug)}${paren ? ` ${paren}` : ''}`)),
      h('button', { type: 'button', class: 'btn small ghost', onclick: () => { spellOkFor = name; spellBox.hidden = true; form.requestSubmit(); } }, 'Keep as typed and save'));
    spellBox.hidden = false;
    spellBox.scrollIntoView({ block: 'center', behavior: 'smooth' });
    return false;
  };

  const form = h('form', { class: 'form', onsubmit: async (e) => {
    e.preventDefault();
    const f = form.elements;
    if (!(await checkSpelling(f.name.value.trim()))) return;
    const ok = await mutate('meds', { method: 'POST', body: {
      id: med?.id,
      name: f.name.value, dose: f.dose.value, instructions: f.instructions.value, about: f.about.value,
      as_needed: f.as_needed.checked,
      times: chemoChk.checked ? [] : [...form.querySelectorAll('.time-input')].map((i) => i.value),
      chemo_before: chemoChk.checked && !f.as_needed.checked && !f.clinic.checked ? Number(chemoSel.value) : null,
      slots: [...form.querySelectorAll('.slot-input')].map((s) => s.value),
      days: [...days], interval_days: f.interval_days.value,
      ext_id: m.ext_id, generic: f.generic.value, notes: f.notes.value, status: f.status.value,
      kind: f.clinic.checked ? 'clinic' : 'regular', prn_min_hours: f.prn_min_hours.value, prn_max_day: f.prn_max_day.value,
      also_prn: f.also_prn.checked && !f.as_needed.checked && !f.clinic.checked,
      take_rules: [...ruleSet],
      bp_hold_below: f.bp_hold_below.value,
      pills_left: f.pills_left.value, pills_per_dose: f.pills_per_dose.value, refill_at: f.refill_at.value, unit: f.unit.value,
      start_date: f.start_date.value, end_date: f.end_date.value,
      cycle_on: cycleVals().on, cycle_off: cycleVals().off, cycle_start: cycleStart.value,
      break_from: breakFrom.value, break_to: breakTo.value,
      active: f.status.value !== 'hold',
    } }, med ? 'Saved' : 'Medication added');
    if (ok) close();
  } },
  field('Name', h('input', { name: 'name', required: true, value: m.name, placeholder: 'e.g. Ondansetron', autocapitalize: 'words',
    onchange: (e) => {
      const about = e.target.form.elements.about;
      const guide = lookupMedInfo(e.target.value);
      if (guide && !about.value.trim()) about.value = guide;
    } })),
  spellBox,
  field('Generic name', h('input', { name: 'generic', value: m.generic || '', placeholder: 'Optional, e.g. hydromorphone' })),
  ruleBox,
  h('div', { class: 'grid2' },
    field('Dose', h('input', { name: 'dose', value: m.dose, placeholder: 'e.g. 8 mg' })),
    field('Counted in', h('select', { name: 'unit' }, Object.entries(UNIT_NAMES).map(([key, [, plural]]) =>
      h('option', { value: key, selected: (m.unit || 'pill') === key }, plural))))),
  field('Instructions', h('input', { name: 'instructions', value: m.instructions, placeholder: 'e.g. Take with food' })),
  field('What it\'s for', h('textarea', { name: 'about', rows: 3, placeholder: 'In everyday words, e.g. "Stops nausea after chemo"' }, m.about || (med ? lookupMedInfo(m.name) || '' : '')),
    'Filled in automatically for many common medicines. Change it to whatever makes sense to you.'),
  h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'as_needed', checked: !!m.as_needed,
    onchange: (e) => {
      scheduleBox.hidden = e.target.checked; limitsBox.hidden = !(e.target.checked || alsoChk.checked); cycleBox.hidden = e.target.checked && !form.elements.clinic.checked;
      alsoOption.hidden = e.target.checked || form.elements.clinic.checked;
      if (e.target.checked && chemoChk.checked) { chemoChk.checked = false; chemoBox.hidden = true; regularBox.hidden = false; }
    } }), 'Taken only as needed (no set times)'),
  chemoOption,
  alsoOption,
  limitsBox,
  scheduleBox,
  h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'clinic', checked: m.kind === 'clinic',
    onchange: (e) => { scheduleBox.hidden = e.target.checked || form.elements.as_needed.checked; cycleBox.hidden = form.elements.as_needed.checked && !e.target.checked; chemoOption.hidden = e.target.checked;
      alsoOption.hidden = e.target.checked || form.elements.as_needed.checked; limitsBox.hidden = e.target.checked || !(form.elements.as_needed.checked || alsoChk.checked); } }),
  h('span', {}, 'Given at the clinic', h('span', { class: 'hint block' }, 'Recorded only: no reminders, logged when it’s given.'))),
  cycleBox,
  h('details', { class: 'more bp-rule', open: !!m.bp_hold_below },
    h('summary', {}, 'Blood pressure check'),
    field('Hold if the top number is under', h('input', { name: 'bp_hold_below', type: 'number', inputmode: 'numeric', min: 60, max: 200, value: m.bp_hold_below ?? '', placeholder: 'e.g. 100' }),
      'For blood pressure or heart medicines. Each dose then says to check blood pressure first. If the top number is under this and there’s dizziness or lightheadedness the same day, Care says to hold the dose and call the care team, and alerts caregivers. Leave blank if not needed.')),
  h('details', { class: 'more', open: !!(m.pills_left != null || m.start_date || m.end_date) },
    h('summary', {}, 'Refills and dates'),
    h('div', { class: 'grid2' },
      field('Amount on hand', h('input', { name: 'pills_left', type: 'number', inputmode: 'decimal', min: 0, step: 'any', value: val(m.pills_left) })),
      field('Usual amount per dose', h('input', { name: 'pills_per_dose', type: 'number', inputmode: 'decimal', min: 0, step: 'any', value: val(m.pills_per_dose) }))),
    field('Remind to refill at', h('input', { name: 'refill_at', type: 'number', inputmode: 'decimal', min: 0, step: 'any', value: val(m.refill_at), placeholder: 'e.g. 7' }), 'Counts down each time a dose is checked off.'),
    h('div', { class: 'grid2' },
      field('Start date', h('input', { name: 'start_date', type: 'date', value: val(m.start_date) })),
      field('End date', h('input', { name: 'end_date', type: 'date', value: val(m.end_date) }))),
    h('p', { class: 'hint' }, 'Dates are handy for meds taken only on certain days of a treatment cycle.')),
  field('Status', h('select', { name: 'status' },
    [['active', 'Active'], ['confirm', 'Active, confirm with pharmacist'], ['hold', 'On hold (no reminders)']].map(([v, label]) =>
      h('option', { value: v, selected: (m.status || (m.active ? 'active' : 'hold')) === v }, label)))),
  field('Pharmacist / care team notes', h('textarea', { name: 'notes', rows: 2, placeholder: 'e.g. Ask about the dose with kidney problems' }, m.notes || '')),
  h('button', { class: 'btn primary block', type: 'submit' }, med ? 'Save' : 'Add medication'),
  // Deleting never removes logged doses: a medicine with doses just leaves the lists and keeps its history.
  med && !isRemoved(med) ? h('button', { type: 'button', class: 'btn danger block', onclick: async () => {
    const n = S.state.logs.filter((l) => l.med_id === med.id).length;
    if (!confirm(n
      ? `Delete ${med.name} from the Meds list?\n\nIts logged doses stay in the history and the report.`
      : `Delete ${med.name}? It has no logged doses.`)) return;
    if (await mutate(`meds/${med.id}`, { method: 'DELETE' }, n ? `${med.name} deleted · its doses are kept` : 'Deleted')) close();
  } }, 'Delete medication') : null);

  // Redraw the preview whenever anything changes (but not when paging the preview's own months).
  let queued = false;
  const redraw = (e) => {
    if (e && calWrap.contains(e.target)) return;
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; if (!cycleBox.hidden) drawPreview(); });
  };
  ['input', 'change', 'click'].forEach((t) => form.addEventListener(t, redraw));
  drawPreview();
  form.elements.name.addEventListener('input', hintRules);
  form.elements.generic.addEventListener('input', hintRules);
  hintRules();
  const close = openSheet(med ? 'Edit medication' : 'New medication', form);
}

// ---------- "what is it for?" ----------

function infoButton(med) {
  return h('button', {
    type: 'button', class: 'info-btn', 'aria-label': `What is ${med.name} for?`,
    onclick: (e) => { e.stopPropagation(); openMedInfo(med); },
  }, 'i');
}

function openMedInfo(med) {
  const about = med.about || lookupMedInfo(`${med.name} ${med.generic || ''}`);
  const block = (label, ...kids) => h('div', { class: 'info-block' }, h('span', { class: 'label' }, label), kids);
  const close = openSheet(medLabel(med), h('div', { class: 'form' },
    block('What it’s for', about
      ? h('p', { class: 'info-text' }, about)
      : h('p', { class: 'muted' }, 'No description yet. Tap “Edit” to add one in your own words.')),
    med.instructions ? block('Instructions', h('p', {}, med.instructions)) : null,
    rulesOf(med).length ? block('How to take it', h('ul', { class: 'rule-list' }, rulesOf(med).map((c) => { const [, icon, , long] = ruleOf(c); return h('li', {}, h('span', { 'aria-hidden': 'true' }, icon), ` ${long}`); }))) : null,
    med.bp_hold_below ? block('Blood pressure check', h('p', {}, `Check blood pressure before each dose. ${bpRuleText(med)}`)) : null,
    med.status === 'confirm' ? h('p', { class: 'chip confirm' }, 'Confirm this one with the pharmacist') : null,
    med.notes ? block('Pharmacist / care team notes', h('p', {}, med.notes)) : null,
    block('When', h('p', {}, scheduleText(med))),
    medCalendar(med),
    cycleDay(med, localNow().date) && med.active ? block('Cycle', h('p', {}, cycleNowText(med, localNow().date)),
      h('button', { type: 'button', class: 'btn primary block', onclick: () => { close(); openCycleSheet(med); } }, 'Change cycle dates')) : null,
    med.pills_left != null ? block('On hand', h('p', {}, amountText(med.pills_left, med))) : null,
    med.active && !med.as_needed && med.kind !== 'clinic' && !(med.end_date && med.end_date < localNow().date)
      ? h('button', { type: 'button', class: 'btn ghost block', onclick: () => { close(); openDoseChange(med); } }, 'Change the dose from a date') : null,
    h('p', { class: 'hint' }, 'General information, not medical advice. The care team knows exactly why it was prescribed; ask them if anything is unclear.'),
    h('button', { type: 'button', class: 'btn ghost block', onclick: () => { close(); openMedForm(med); } }, 'Edit')));
}

// A new dose from a set day (e.g. 15 mg every second day → 10 mg every day from Nov 26).
// The old entry ends the day before and keeps every dose already logged, so the history stays true;
// a new entry starts on the first day of the new dose, with the same times, cycle and rules.
function openDoseChange(med) {
  const today = localNow().date;
  const fmt = (d) => fmtDate(d, { weekday: 'short', month: 'short', day: 'numeric' });
  const doseIn = h('input', { type: 'text', required: true, value: med.dose || '', placeholder: 'e.g. 10 mg', 'aria-label': 'New dose' });
  const pillsIn = h('input', { type: 'number', inputmode: 'decimal', min: 0.5, max: 1000, step: 0.5, required: true, value: String(med.pills_per_dose ?? 1), 'aria-label': 'Amount each time' });
  const every = Number(med.interval_days) || 0;
  const howOften = h('select', { 'aria-label': 'How often' },
    h('option', { value: 'same' }, `Same as now (${scheduleText(med)})`),
    every > 1 ? h('option', { value: '1' }, 'Every day') : null,
    every !== 2 ? h('option', { value: '2' }, 'Every second day') : null);
  const firstIn = h('input', { type: 'date', required: true, value: today, min: med.start_date || undefined, 'aria-label': 'First day of the new dose' });
  const instrIn = h('textarea', { rows: 2, placeholder: 'e.g. Take 1 capsule every day' }, med.instructions || '');
  const note = h('p', { class: 'hint', 'aria-live': 'polite' });
  const check = () => {
    const d = firstIn.value;
    const already = d && S.state.logs.some((l) => l.med_id === med.id && l.date === d && l.status === 'taken');
    note.textContent = !d ? '' : `${med.name} ${med.dose || ''} ends ${fmt(addDays(d, -1))} and keeps its logged doses. The new dose starts ${fmt(d)}.`
      + (already ? ` A dose is already checked off on ${fmt(d)}; it stays as the old dose. If that one was the new dose, change the date to that day and check it off again after saving.` : '');
  };
  firstIn.addEventListener('input', check);
  check();
  const form = h('form', { class: 'form', onsubmit: async (e) => {
    e.preventDefault();
    const first = firstIn.value;
    if (!first) return toast('Pick the first day of the new dose.', true);
    if (med.start_date && first <= med.start_date) return toast(`The first day has to be after ${fmt(med.start_date)}, when the current dose started.`, true);
    const interval = howOften.value === 'same' ? every : Number(howOften.value);
    const rules = rulesOf(med);
    const copy = {
      name: med.name, times: med.times, days: med.days, slots: med.slots, as_needed: 0, pills_left: med.pills_left, refill_at: med.refill_at,
      about: med.about, unit: med.unit, ext_id: med.ext_id, generic: med.generic, status: med.status, kind: med.kind,
      prn_min_hours: med.prn_min_hours, prn_max_day: med.prn_max_day, chemo_before: med.chemo_before, also_prn: med.also_prn,
      bp_hold_below: med.bp_hold_below, take_rules: rules,
      cycle_on: med.cycle_on, cycle_off: med.cycle_off, cycle_start: med.cycle_start,
    };
    const was = `${med.dose || ''}${every > 1 ? ` every ${every === 2 ? 'second' : `${every}th`} day` : ''}`.trim();
    try {
      await api('meds', { method: 'POST', body: {
        ...copy, dose: doseIn.value.trim(), pills_per_dose: Number(pillsIn.value), interval_days: interval,
        start_date: first, end_date: med.end_date && med.end_date >= first ? med.end_date : null,
        break_from: med.break_to && med.break_to >= first ? med.break_from : null, break_to: med.break_to && med.break_to >= first ? med.break_to : null,
        instructions: instrIn.value.trim(),
        notes: [`New dose from ${fmtDate(first, { month: 'short', day: 'numeric', year: 'numeric' })} (first day). Was ${was} until ${fmtDate(addDays(first, -1), { month: 'short', day: 'numeric' })}.`, med.notes].filter(Boolean).join(' '),
      } });
      await api('meds', { method: 'POST', body: {
        ...copy, id: med.id, dose: med.dose, pills_per_dose: med.pills_per_dose, interval_days: every,
        start_date: med.start_date, end_date: addDays(first, -1), break_from: med.break_from, break_to: med.break_to,
        instructions: med.instructions,
        notes: [`Changed to ${doseIn.value.trim()} from ${fmtDate(first, { month: 'short', day: 'numeric', year: 'numeric' })}. This entry keeps the earlier doses.`, med.notes].filter(Boolean).join(' '),
      } });
    } catch (err) { return toast(err.message, true); }
    await refresh();
    close();
    toast(`${med.name} ${doseIn.value.trim()} starts ${fmt(first)}`);
  } },
  h('p', { class: 'muted' }, `Now: ${medLabel(med)} · ${scheduleText(med)}`),
  field('New dose', doseIn),
  field(`Amount each time (${UNIT_NAMES[med.unit || 'pill'][1]})`, pillsIn),
  field('How often', howOften),
  field('First day of the new dose', firstIn),
  field('Instructions', instrIn),
  note,
  h('p', { class: 'hint' }, 'The times, cycle, blister pack and “how to take it” rules carry over. You can change them afterwards with Edit.'),
  h('button', { class: 'btn primary block', type: 'submit' }, 'Save the new dose'));
  const close = openSheet(`Change ${med.name} dose`, form);
}

// "Today is day 9 of 28 · taking it. Break starts Thu, Nov 13."
function cycleNowText(med, today) {
  const c = cycleDay(med, today);
  if (!c) return '';
  const fmt = (d) => fmtDate(d, { weekday: 'short', month: 'short', day: 'numeric' });
  const brk = breakOn(med, today);
  if (med.cycle_start > today && brk) return `Waiting to start: no doses until ${fmt(addDays(med.cycle_start, -1))}. Day 1 is ${fmt(med.cycle_start)}.`;
  if (brk && !c.onBreak) return `Today is day ${c.day} of ${c.len}, but it’s a one-time break day.`;
  return c.onBreak ? `Today is day ${c.day} of ${c.len}: a break day. Back on ${fmt(c.backOn)}.`
    : `Today is day ${c.day} of ${c.len}: taking it. Break starts ${fmt(addDays(today, Number(med.cycle_on) - c.day + 1))}.`;
}

// Set up a cycle in plain dates: the first day, when the week off starts, how long it is, and what happens after.
function openCycleSheet(med) {
  const today = localNow().date;
  const fmt = (d) => fmtDate(d, { weekday: 'short', month: 'short', day: 'numeric' });
  const between = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
  const on0 = Number(med.cycle_on), off0 = Number(med.cycle_off);
  const c = cycleDay(med, today);
  // Starts out as the next cycle by the current pattern; change any date to match the care team's plan.
  const first0 = med.cycle_start > today ? med.cycle_start : c.onBreak ? c.backOn : addDays(today, on0 + off0 - c.day + 1);
  const firstIn = h('input', { type: 'date', value: first0 });
  const offIn = h('input', { type: 'date', value: addDays(first0, on0) });
  const daysIn = h('input', { type: 'number', inputmode: 'numeric', min: 1, max: 60, value: String(off0), 'aria-label': 'Days off' });
  let offTouched = false;
  let repeat = true;
  const every = Number(med.interval_days) || 0;
  const preview = h('div', { class: 'cycle-plan', 'aria-live': 'polite' });
  const problem = h('p', { class: 'limit-note warn', hidden: true });
  const calWrap = h('div');
  const saveBtn = h('button', { type: 'button', class: 'btn primary block', onclick: () => save() }, 'Save');

  const plan = () => {
    const first = firstIn.value, offStart = offIn.value, nOff = Math.round(Number(daysIn.value));
    if (!first) return { error: 'Pick the first day of the new cycle.' };
    if (!offStart) return { error: 'Pick the day the week off starts.' };
    if (offStart <= first) return { error: 'The week off has to start after the first day of the cycle.' };
    if (between(first, offStart) > 180) return { error: 'That’s more than 180 days of taking it. Check the dates.' };
    if (!(nOff >= 1 && nOff <= 60)) return { error: 'Days off should be between 1 and 60.' };
    const offEnd = addDays(offStart, nOff - 1);
    const body = {
      id: med.id, cycle_start: first, cycle_on: between(first, offStart), cycle_off: nOff,
      // Waiting for a later start: nothing until then. Otherwise any one-time break is cleared.
      break_from: first > today ? today : null, break_to: first > today ? addDays(first, -1) : null,
      end_date: repeat ? null : offEnd,
    };
    // Every other day (or every N days) counts from day 1 of the new cycle.
    if ((med.start_date && med.start_date > first) || (every > 1 && (!med.start_date || between(med.start_date, first) % every !== 0))) body.start_date = first;
    return { body, first, offStart, offEnd, nOff };
  };

  const draw = () => {
    if (!offTouched && firstIn.value) offIn.value = addDays(firstIn.value, on0);
    const p = plan();
    problem.hidden = !p.error;
    problem.textContent = p.error || '';
    saveBtn.disabled = !!p.error;
    if (p.error) { preview.replaceChildren(); calWrap.replaceChildren(); return; }
    const nOn = p.body.cycle_on;
    const how = every === 2 ? ', every other day' : every > 2 ? `, every ${every} days` : '';
    preview.replaceChildren(
      p.first > today ? h('p', {}, `⏸ No doses from today until ${fmt(addDays(p.first, -1))}.`) : null,
      h('p', {}, h('strong', {}, `Take it: ${fmt(p.first)} to ${fmt(addDays(p.offStart, -1))}`), ` (${nOn} days${how})`),
      h('p', {}, h('strong', {}, `Off: ${fmt(p.offStart)} to ${fmt(p.offEnd)}`), ` (${p.nOff} day${p.nOff === 1 ? '' : 's'})`),
      h('p', {}, repeat ? `Then it repeats: the next cycle starts ${fmt(addDays(p.offEnd, 1))}.` : 'Then it stops until you set up the next cycle here.'));
    calWrap.replaceChildren(medCalendar({ ...med, ...p.body, end_date: p.body.end_date,
      start_date: p.body.start_date || med.start_date }, { month: p.first.slice(0, 7) }));
  };

  const after = h('div', { class: 'segmented two', role: 'group', 'aria-label': 'After the week off' });
  const setRepeat = (v) => { repeat = v; after.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String((b.dataset.v === '1') === v))); draw(); };
  after.append(
    h('button', { type: 'button', 'data-v': '1', 'aria-pressed': String(repeat), onclick: () => setRepeat(true) }, 'Repeat the same'),
    h('button', { type: 'button', 'data-v': '0', 'aria-pressed': String(!repeat), onclick: () => setRepeat(false) }, 'Stop, I’ll set the next'));
  const step = (n) => { daysIn.value = String(Math.min(60, Math.max(1, (Number(daysIn.value) || 1) + n))); draw(); };
  firstIn.addEventListener('input', draw);
  offIn.addEventListener('input', () => { offTouched = true; draw(); });
  daysIn.addEventListener('input', draw);

  const save = async () => {
    const p = plan();
    if (p.error) return;
    const ok = await mutate('medcycle', { method: 'POST', body: p.body }, 'Cycle saved');
    if (!ok) return;
    close();
    const fresh = S.state.meds.find((m) => m.id === med.id);
    if (fresh) openMedInfo(fresh);
  };
  const close = openSheet(`${med.name}: cycle dates`, h('div', { class: 'form' },
    h('p', { class: 'muted' }, `Now: ${cycleNowText(med, today)}`),
    field('1. First day of the new cycle', firstIn, 'Day 1. Can be today, a later date, or an earlier date to fix the current cycle.'),
    field('2. Week off starts', offIn),
    h('div', { class: 'field' }, h('span', { class: 'label' }, '3. Days off'),
      h('div', { class: 'cycle-step' },
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'One day fewer', onclick: () => step(-1) }, '−'),
        daysIn,
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'One day more', onclick: () => step(1) }, '+'),
        h('span', { class: 'muted' }, 'days'))),
    h('span', { class: 'label' }, '4. After the days off'),
    after,
    problem,
    preview,
    calWrap,
    saveBtn,
    h('p', { class: 'hint' }, 'Doses already checked off stay as they are.')));
  draw();
}

// A month calendar for one medicine: the days it's taken, the days off (cycle breaks), and doses checked off.
function medCalendar(med, { month: startMonth, onMonth } = {}) {
  const now = localNow();
  let month = startMonth || now.date.slice(0, 7);
  const inDates = (d) => !(med.start_date && d < med.start_date) && !(med.end_date && d > med.end_date);
  const scheduled = (d) => med.active && (!med.as_needed || med.kind === 'clinic') && (med.kind !== 'clinic' || med.days.length)
    && (med.kind === 'clinic' ? medOnDate(med, d) : doseTimes(med, d).length > 0);
  const off = (d) => med.active && (!med.as_needed || med.kind === 'clinic') && inDates(d) && !!breakOn(med, d);
  const takenOn = (d) => S.state.logs.some((l) => l.med_id === med.id && l.date === d && l.status === 'taken');
  const box = h('div', { class: 'card calendar med-cal' });

  // "Next week off: Thu, Nov 13 to Wed, Nov 19", or the break she's in now.
  const nextBreak = () => {
    let d = now.date;
    for (let i = 0; i < 200 && !off(d); i++) d = addDays(d, 1);
    if (!off(d)) return null;
    const from = d;
    while (off(addDays(d, 1))) d = addDays(d, 1);
    const fmt = (x) => fmtDate(x, { weekday: 'short', month: 'short', day: 'numeric' });
    const days = Math.round((Date.parse(d) - Date.parse(from)) / 864e5) + 1;
    const what = days % 7 === 0 ? `${days / 7 === 1 ? 'Week' : `${days / 7} weeks`} off` : `${days} day${days === 1 ? '' : 's'} off`;
    return from === now.date || off(now.date) ? `On a break now: ${what.toLowerCase()} until ${fmt(d)}, ${backText(med, d)}`
      : `Next ${what.toLowerCase()}: ${fmt(from)} to ${fmt(d)}`;
  };

  const draw = () => {
    const [y, m] = month.split('-').map(Number);
    const first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
    const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const cells = Array.from({ length: first }, () => h('span'));
    let nTake = 0, nOff = 0;
    for (let d = 1; d <= daysInMonth; d++) {
      const date = `${month}-${String(d).padStart(2, '0')}`;
      const take = scheduled(date), rest = !take && off(date), done = takenOn(date);
      if (take) nTake++;
      if (rest) nOff++;
      cells.push(h('span', {
        class: `mcal-day${take ? ' take' : ''}${rest ? ' off' : ''}${date === now.date ? ' today' : ''}${date < now.date ? ' past' : ''}`,
        'aria-label': `${fmtDate(date, { weekday: 'long', month: 'long', day: 'numeric' })}: ${take ? 'take it' : rest ? 'break, none' : 'not scheduled'}${done ? ', taken' : ''}`,
      }, h('span', { class: 'cal-num' }, String(d)),
      h('span', { class: 'mcal-mark', 'aria-hidden': 'true' }, done ? '✓' : rest ? 'off' : take ? '●' : '')));
    }
    const shift = (n) => {
      const t = new Date(Date.UTC(y, m - 1 + n, 1));
      month = `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}`;
      onMonth?.(month);
      draw();
    };
    const monthName = new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    const nb = nextBreak();
    const c = cycleDay(med, now.date);
    box.replaceChildren(
      h('div', { class: 'cal-head' },
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Previous month', onclick: () => shift(-1) }, '‹'),
        h('strong', {}, monthName),
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Next month', onclick: () => shift(1) }, '›')),
      h('div', { class: 'cal-grid' },
        ['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d) => h('span', { class: 'cal-wd', 'aria-hidden': 'true' }, d)), cells),
      h('div', { class: 'mcal-legend' },
        h('span', {}, h('i', { class: 'mcal-key take' }), 'Take it'),
        h('span', {}, h('i', { class: 'mcal-key off' }), 'Break (no doses)'),
        h('span', {}, h('b', {}, '✓'), ' Taken')),
      h('p', { class: 'mcal-note' }, [
        !med.active ? 'On hold: no doses scheduled.' : null,
        med.active && med.as_needed && med.kind !== 'clinic' ? 'Taken as needed, so there are no set days. ✓ shows the days it was taken.' : null,
        med.active && !nTake && !nOff && !(med.as_needed && med.kind !== 'clinic') ? 'Nothing scheduled this month.' : null,
        c ? (med.cycle_start > now.date ? `The new cycle starts ${fmtDate(med.cycle_start, { weekday: 'short', month: 'short', day: 'numeric' })}.` : `Today is day ${c.day} of the ${c.len}-day cycle.`) : null,
        nb,
      ].filter(Boolean).join(' ')));
  };
  draw();
  return box;
}

// ---------- appointments ----------

function apptRow(a) {
  const date = a.at.slice(0, 10);
  return h('button', { class: 'row tappable appt', onclick: () => openApptForm(a) },
    h('div', { class: 'date-badge' }, h('span', {}, fmtDate(date, { month: 'short' })), h('strong', {}, String(Number(date.slice(8))))),
    h('div', { class: 'row-main' },
      h('div', { class: 'row-title' }, a.title),
      h('div', { class: 'row-sub' }, `${fmtDate(date, { weekday: 'short' })} · ${fmtTime(a.at.slice(11))}${a.location ? ` · ${a.location}` : ''}`),
      a.notes ? h('div', { class: 'row-sub notes-preview' }, a.notes) : null),
    h('span', { class: 'chev', 'aria-hidden': 'true' }, '›'));
}

// ---------- circle of care ----------

const telHref = (n) => `tel:${n.replace(/[^\d+]/g, '')}`;
const ROLES = ['Hematologist / oncologist', 'Oncology nurse', 'Nurse navigator', 'Pharmacist', 'Family doctor',
  'Palliative care', 'Home care nurse', 'Social worker', 'Dietitian', 'Clinic', 'Other'];

function openCircle() {
  (S.cal ||= { month: localNow().date.slice(0, 7), sel: localNow().date }).mode = 'circle';
  setTab('appts');
}

function viewCircle() {
  const people = S.state.contacts || [];
  const card = (c) => h('div', { class: `card contact${c.urgent ? ' urgent' : ''}` },
    h('div', { class: 'contact-head' },
      h('div', {},
        h('strong', { class: 'contact-name' }, c.name),
        h('div', { class: 'row-sub' }, [c.role, c.org].filter(Boolean).join(' · '))),
      h('button', { class: 'link', onclick: () => openContactForm(c) }, 'Edit')),
    c.urgent ? h('span', { class: 'chip urgent-chip' }, 'Call for fevers & warning signs') : null,
    h('div', { class: 'contact-actions' },
      c.phone ? h('a', { class: 'btn small primary', href: telHref(c.phone) }, `Call ${c.phone}`) : null,
      c.phone2 ? h('a', { class: 'btn small ghost', href: telHref(c.phone2) }, `After hours ${c.phone2}`) : null,
      c.email ? h('a', { class: 'btn small ghost', href: `mailto:${c.email}` }, 'Email') : null),
    c.notes ? h('p', { class: 'row-sub contact-notes' }, c.notes) : null);
  return [
    people.length ? people.map(card)
      : empty('Add the doctors, nurses, pharmacist and clinic numbers so they’re one tap away.',
        h('button', { class: 'btn primary', onclick: () => openContactForm() }, 'Add a person')),
    people.length ? h('button', { class: 'btn ghost block', onclick: () => openContactForm() }, '+ Add a person') : null,
    h('p', { class: 'hint' }, 'People marked “Call for fevers & warning signs” appear on the red “Call the care team now” screen.'),
  ];
}

function openContactForm(c) {
  const p = c || { name: '', role: '', org: '', phone: '', phone2: '', email: '', notes: '', urgent: 0 };
  const form = h('form', { class: 'form', onsubmit: async (e) => {
    e.preventDefault();
    const f = form.elements;
    const ok = await mutate('contacts', { method: 'POST', body: {
      id: c?.id, name: f.name.value, role: f.role.value, org: f.org.value, phone: f.phone.value,
      phone2: f.phone2.value, email: f.email.value, notes: f.notes.value, urgent: f.urgent.checked,
    } }, c ? 'Saved' : 'Added to the circle of care');
    if (ok) close();
  } },
  field('Name', h('input', { name: 'name', required: true, value: p.name, placeholder: 'e.g. Dr. Patel', autocapitalize: 'words' })),
  field('Role', h('input', { name: 'role', value: p.role, list: 'role-list', placeholder: 'Pick or type' })),
  h('datalist', { id: 'role-list' }, ROLES.map((r) => h('option', { value: r }))),
  field('Clinic or hospital', h('input', { name: 'org', value: p.org, placeholder: 'e.g. Cancer Centre, 3rd floor' })),
  h('div', { class: 'grid2' },
    field('Phone', h('input', { name: 'phone', type: 'tel', value: p.phone })),
    field('After hours', h('input', { name: 'phone2', type: 'tel', value: p.phone2 }))),
  field('Email', h('input', { name: 'email', type: 'email', value: p.email, autocapitalize: 'off' })),
  field('Notes', h('textarea', { name: 'notes', rows: 2, placeholder: 'e.g. Best to call before 3 PM; fax for refills' }, p.notes)),
  h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'urgent', checked: !!p.urgent }),
    h('span', {}, 'Call for fevers & warning signs', h('span', { class: 'hint block' }, 'Shows on the red “Call the care team now” screen.'))),
  h('button', { class: 'btn primary block', type: 'submit' }, c ? 'Save' : 'Add'),
  c ? h('button', { type: 'button', class: 'btn danger block', onclick: async () => {
    if (confirm(`Remove ${c.name} from the circle of care?`) && await mutate(`contacts/${c.id}`, { method: 'DELETE' }, 'Removed')) close();
  } }, 'Remove') : null);
  const close = openSheet(c ? 'Edit contact' : 'Add to the circle of care', form);
}

function viewAppts() {
  const now = localNow();
  const mode = (S.cal ||= { month: now.date.slice(0, 7), sel: now.date }).mode || 'appts';
  const switcher = h('div', { class: 'segmented two', role: 'group', 'aria-label': 'Visits section' },
    [['appts', 'Appointments'], ['circle', 'Circle of care']].map(([m, label]) => h('button', {
      type: 'button', 'aria-pressed': String(mode === m), onclick: () => { S.cal.mode = m; render(); },
    }, label)));
  if (mode === 'circle') {
    return [header('Circle of care', null, h('button', { class: 'btn primary small', onclick: () => openContactForm() }, '+ Add')), switcher, viewCircle()];
  }
  const C = (S.cal ||= { month: now.date.slice(0, 7), sel: now.date });
  const isPast = (a) => wallMs(a.at.slice(0, 10), a.at.slice(11)) < now.ms - 60 * 60e3;
  const upcoming = S.state.appts.filter((a) => !isPast(a));
  const past = S.state.appts.filter(isPast).reverse().slice(0, 10);
  const onDay = S.state.appts.filter((a) => a.at.slice(0, 10) === C.sel);

  return [
    header('Appointments', null, h('button', { class: 'btn primary small', onclick: () => openApptForm(null, C.sel) }, '+ Add')),
    switcher,
    monthCalendar(C, now),
    section(fmtDate(C.sel, { weekday: 'long', month: 'long', day: 'numeric' }),
      onDay.length
        ? h('div', { class: 'list' }, onDay.map(apptRow))
        : h('div', { class: 'card day-empty' },
          h('span', { class: 'muted' }, 'No appointments this day.'),
          h('button', { class: 'btn small', onclick: () => openApptForm(null, C.sel) }, '+ Add one'))),
    upcoming.length ? section('All upcoming', h('div', { class: 'list' }, upcoming.map(apptRow))) : null,
    past.length ? section('Recent', h('div', { class: 'list muted-list' }, past.map(apptRow))) : null,
  ];
}

// A month grid: dots mark days with appointments; tap a day to list them below.
function monthCalendar(C, now) {
  const [y, m] = C.month.split('-').map(Number);
  const first = `${C.month}-01`;
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const counts = {};
  for (const a of S.state.appts) if (a.at.startsWith(C.month)) counts[a.at.slice(0, 10)] = (counts[a.at.slice(0, 10)] || 0) + 1;
  const shift = (n) => {
    const d = new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
    C.month = d;
    C.sel = d === now.date.slice(0, 7) ? now.date : `${d}-01`;
    render();
  };

  const cells = [];
  for (let i = 0; i < weekday(first); i++) cells.push(h('span', { class: 'cal-blank', 'aria-hidden': 'true' }));
  for (let d = 1; d <= daysInMonth; d++) {
    const date = `${C.month}-${String(d).padStart(2, '0')}`;
    const n = counts[date] || 0;
    cells.push(h('button', {
      class: `cal-day${date === now.date ? ' today' : ''}${date === C.sel ? ' selected' : ''}${date < now.date ? ' past' : ''}`,
      'aria-pressed': String(date === C.sel),
      'aria-label': `${fmtDate(date, { weekday: 'long', month: 'long', day: 'numeric' })}${n ? `, ${n} appointment${n > 1 ? 's' : ''}` : ''}`,
      onclick: () => { C.sel = date; render(); },
    }, h('span', { class: 'cal-num' }, String(d)),
    h('span', { class: 'cal-dots', 'aria-hidden': 'true' }, Array.from({ length: Math.min(n, 3) }, () => h('i')))));
  }

  const monthName = new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  return h('div', { class: 'card calendar' },
    h('div', { class: 'cal-head' },
      h('button', { class: 'icon-btn', 'aria-label': 'Previous month', onclick: () => shift(-1) }, '‹'),
      h('strong', {}, monthName),
      C.month !== now.date.slice(0, 7)
        ? h('button', { class: 'btn small ghost', onclick: () => { C.month = now.date.slice(0, 7); C.sel = now.date; render(); } }, 'Today')
        : null,
      h('button', { class: 'icon-btn', 'aria-label': 'Next month', onclick: () => shift(1) }, '›')),
    h('div', { class: 'cal-grid' },
      ['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d) => h('span', { class: 'cal-wd', 'aria-hidden': 'true' }, d)),
      cells));
}

const REMIND_OPTIONS = [[10080, '1 week before'], [1440, '1 day before'], [120, '2 hours before'], [60, '1 hour before'], [30, '30 minutes before']];

function openApptForm(appt, onDate) {
  const a = appt || { title: '', at: `${onDate || addDays(localNow().date, 1)}T09:00`, location: '', notes: '', remind: [1440, 120] };
  const form = h('form', { class: 'form', onsubmit: async (e) => {
    e.preventDefault();
    const f = form.elements;
    const ok = await mutate('appts', { method: 'POST', body: {
      id: appt?.id, title: f.title.value, date: f.date.value, time: f.time.value,
      location: f.location.value, notes: f.notes.value,
      remind: REMIND_OPTIONS.map(([m]) => m).filter((m) => f[`r${m}`].checked),
    } }, appt ? 'Saved' : 'Appointment added');
    if (ok) close();
  } },
  field('What', h('input', { name: 'title', required: true, value: a.title, placeholder: 'e.g. Oncology check-in, Infusion', autocapitalize: 'sentences' }),
    'Put “chemo” or “treatment” in the title to make it a chemo day: premeds are timed from it and show on Today.'),
  h('div', { class: 'grid2' },
    field('Date', h('input', { name: 'date', type: 'date', required: true, value: a.at.slice(0, 10) })),
    field('Time', h('input', { name: 'time', type: 'time', required: true, value: a.at.slice(11, 16) }))),
  field('Where', h('input', { name: 'location', value: a.location, placeholder: 'e.g. Cancer Center, 3rd floor' })),
  field('Notes', h('textarea', { name: 'notes', rows: 3, placeholder: 'Questions to ask, what to bring…' }, a.notes)),
  h('fieldset', { class: 'fieldset' }, h('legend', { class: 'label' }, 'Remind'),
    REMIND_OPTIONS.map(([m, label]) => h('label', { class: 'check' },
      h('input', { type: 'checkbox', name: `r${m}`, checked: a.remind.includes(m) }), label))),
  h('button', { class: 'btn primary block', type: 'submit' }, appt ? 'Save' : 'Add appointment'),
  appt ? h('button', { type: 'button', class: 'btn danger block', onclick: async () => {
    if (!confirm(`Delete “${appt.title}”?`)) return;
    if (await mutate(`appts/${appt.id}`, { method: 'DELETE' }, 'Deleted')) close();
  } }, 'Delete appointment') : null);
  const close = openSheet(appt ? 'Edit appointment' : 'New appointment', form);
}

// ---------- notes & history ----------

const FEELINGS = [[1, '😣', 'Rough'], [2, '😕', 'Low'], [3, '😐', 'Okay'], [4, '🙂', 'Good'], [5, '😄', 'Great']];

function viewNotes() {
  const d = S.noteDraft;
  const feelingBtns = h('div', { class: 'feelings', role: 'group', 'aria-label': `How is ${who()} feeling?` },
    FEELINGS.map(([v, emoji, label]) => h('button', {
      type: 'button', class: 'feeling', 'aria-pressed': String(d.feeling === v),
      onclick: () => { d.feeling = d.feeling === v ? null : v; render(); },
    }, h('span', { class: 'emoji' }, emoji), h('span', {}, label))));

  const ta = h('textarea', { rows: 3, placeholder: 'Symptoms, side effects, questions for the doctor…',
    oninput: (e) => { d.text = e.target.value; } }, d.text);

  const save = async () => {
    if (await mutate('journal', { method: 'POST', body: { text: d.text, feeling: d.feeling, by: S.name } }, 'Note saved')) {
      S.noteDraft = { text: '', feeling: null };
      ta.blur();
      goHome();
    }
  };

  const now = localNow();
  const byDate = new Map();
  for (const j of S.state.journal) {
    if (!byDate.has(j.date)) byDate.set(j.date, []);
    byDate.get(j.date).push(j);
  }

  return [
    header('Notes'),
    h('div', { class: 'card form' },
      h('span', { class: 'label' }, `How is ${who()} feeling today?`),
      feelingBtns, ta,
      h('button', { class: 'btn primary block', type: 'button', onclick: save }, 'Save note')),
    byDate.size ? section('Journal', [...byDate.entries()].map(([date, items]) =>
      h('div', { class: 'journal-day' },
        h('h3', { class: 'journal-date' }, dayLabel(date, now.date)),
        items.map((j) => h('article', { class: 'card note' },
          h('div', { class: 'note-head' },
            j.feeling ? h('span', { class: 'chip' }, `${FEELINGS[j.feeling - 1][1]} ${FEELINGS[j.feeling - 1][2]}`) : null,
            h('span', { class: 'muted small' }, `${fmtStamp(j.created_at)}${j.created_by ? ` · ${j.created_by}` : ''}`),
            h('button', { class: 'icon-btn small', 'aria-label': 'Delete note', onclick: () => {
              if (confirm('Delete this note?')) mutate(`journal/${j.id}`, { method: 'DELETE' });
            } }, '✕')),
          j.text ? h('p', { class: 'note-text' }, j.text) : null))))) : null,
  ];
}

// ---------- report (for the doctor) ----------

const medLabel = (m) => [m.name, m.dose].filter(Boolean).join(' ');
const STATUS_TEXT = { taken: 'Taken', skipped: 'Skipped', missed: 'Not recorded' };

function buildReport() {
  const R = S.report;
  const now = localNow();
  const med = R.med === 'all' ? null : S.state.meds.find((m) => String(m.id) === R.med) || null;
  const totals = { taken: 0, skipped: 0, missed: 0, prn: 0 };
  const days = [];
  const end = R.days === 1 ? R.end || now.date : now.date;
  for (let i = 0; i < R.days; i++) {
    const day = addDays(end, -i);
    const slots = doseSlots(day)
      .filter((s) => !med || s.med.id === med.id)
      .map((s) => ({ ...s, status: slotStatus(s, day, now) }))
      .filter((s) => s.status !== 'upcoming');
    const prn = S.state.logs
      .filter((l) => l.date === day && l.time.length === 8 && l.status === 'taken' && (!med || l.med_id === med.id))
      .map((log) => ({ log, med: S.state.meds.find((m) => m.id === log.med_id) }))
      .filter((x) => x.med);
    const notes = med ? [] : S.state.journal.filter((j) => j.date === day);
    const pain = (S.state.pain || []).filter((p) => p.date === day).sort(byWhen);
    const water = waterTotal(day);
    const exercise = exerciseOn(day);
    const temps = tempsOn(day);
    const checkins = checkinsOn(day);
    const episodes = episodesOn(day);
    const bowel = bowelOn(day);
    const vitals = vitalsOn(day);
    const weights = weightsOn(day);
    for (const s of slots) totals[s.status]++;
    totals.prn += prn.length;
    if (slots.length || prn.length || notes.length || pain.length || water || exercise.length || temps.length || checkins.length || episodes.length || bowel.length || vitals.length || weights.length) {
      days.push({ day, slots, prn, notes, pain, water, exercise, temps, checkins, episodes, bowel, vitals, weights, taken: slots.filter((s) => s.status === 'taken').length });
    }
  }
  const counted = totals.taken + totals.skipped + totals.missed;
  return {
    med, now, days, totals, end,
    from: addDays(end, -(R.days - 1)),
    pct: counted ? Math.round((totals.taken / counted) * 100) : null,
  };
}

// Date labels under the charts: every day for a week, then sparser; the newest is always labelled.
const axisEvery = (n) => (n <= 7 ? 1 : n <= 14 ? 2 : n <= 31 ? 7 : 14);
const axisAnchor = (i, n) => (n > 7 && i === n - 1 ? 'end' : n > 7 && i === 0 ? 'start' : 'middle');
const shortDate = (d) => fmtDate(d, { month: 'short', day: 'numeric' });
const doseDetail = (s) => {
  if (s.log?.status !== 'taken') return STATUS_TEXT[s.status];
  const n = pillsOf(s.log, s.med);
  const pills = n !== 1 || (s.med.unit || 'pill') !== 'pill' ? `, ${amountText(n, s.med)}` : '';
  return s.log.taken_time
    ? `Taken at ${fmtTime(s.log.taken_time)}${pills} (logged later)`
    : `Taken${pills} (checked off ${fmtStamp(s.log.logged_at)})`;
};
const extraLabel = (p) => `${p.med.as_needed ? 'Taken as needed' : 'Extra dose'}, ${amountText(pillsOf(p.log, p.med), p.med)}`;

// A day's doses and pain ratings merged in time order, so a doctor can see
// e.g. "2:30 AM pain 8/10" right beside "2:30 AM hydromorphone, 2 pills".
function dayTimeline(d) {
  return [
    ...d.slots.map((s) => ({ t: s.t, kind: 'dose', med: s.med, status: s.status, text: doseDetail(s) })),
    ...d.prn.map((p) => ({ t: doseTime(p.log), kind: 'dose', med: p.med, status: 'taken', text: extraLabel(p) })),
    ...d.pain.map((p) => ({ t: p.time, kind: 'pain', p })),
    ...d.temps.map((x) => ({ t: x.time, kind: 'temp', x })),
    ...d.episodes.map((ep) => ({ t: ep.time, kind: 'episode', ep })),
    ...d.bowel.map((b) => ({ t: b.time, kind: 'bowel', b })),
    ...d.vitals.map((v) => ({ t: v.time, kind: 'vitals', v })),
    ...d.weights.map((w) => ({ t: w.time, kind: 'weight', w })),
  ].sort((a, b) => a.t.localeCompare(b.t) || (a.kind === 'dose' ? 1 : -1));
}

function reportText(r) {
  const t = r.totals;
  const lines = [
    'Medication report',
    r.from === r.end ? fmtDate(r.end, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })
      : `${shortDate(r.from)} – ${shortDate(r.end)}, ${r.end.slice(0, 4)}`,
    r.med ? `${medLabel(r.med)} · ${scheduleText(r.med)}${r.med.instructions ? ` · ${r.med.instructions}` : ''}` : 'All medications',
    `Taken ${t.taken} of ${t.taken + t.skipped + t.missed} scheduled doses${r.pct != null ? ` (${r.pct}%)` : ''} · Skipped ${t.skipped} · Not recorded ${t.missed} · As-needed or extra doses ${t.prn}`,
  ];
  if (!r.med) lines.push(...symptomText(r));
  for (const d of r.days) {
    lines.push('', fmtDate(d.day, { weekday: 'short', month: 'short', day: 'numeric' }));
    for (const e of dayTimeline(d)) {
      lines.push(e.kind === 'pain'
        ? `  ${fmtTime(e.t)}  Pain ${e.p.score}/10 (${painWord(e.p.score).toLowerCase()})${e.p.note ? ` - ${e.p.note}` : ''}`
        : e.kind === 'bowel'
          ? `  ${fmtTime(e.t)}  Bowel movement: ${bowelText(e.b)}${e.b.note ? ` - ${e.b.note}` : ''}`
        : e.kind === 'episode'
          ? `  ${fmtTime(e.t)}  ${e.ep.name} (${e.ep.severity})${e.ep.area ? `, ${e.ep.area}` : ''}: ${e.ep.ended_at && !noLength(e.ep) ? `lasted ${fmtLength(epMinutes(e.ep))}` : lengthText(e.ep)}${e.ep.note ? ` - ${e.ep.note}` : ''}`
        : e.kind === 'weight'
          ? `  ${fmtTime(e.t)}  Weight ${fmtWeight(e.w.kg)}${e.w.note ? ` - ${e.w.note}` : ''}`
        : e.kind === 'vitals'
          ? `  ${fmtTime(e.t)}  ${vitalsText(e.v)}${vitalWarnings(e.v).length ? ` (${vitalWarnings(e.v).join('; ')})` : ''}${e.v.note ? ` - ${e.v.note}` : ''}`
        : e.kind === 'temp'
          ? `  ${fmtTime(e.t)}  Temperature ${fmtTemp(e.x.temp_f)}${e.x.chills ? ' with chills' : ''}${e.x.temp_f >= feverF() ? ' (FEVER)' : ''}${e.x.note ? ` - ${e.x.note}` : ''}`
          : `  ${fmtTime(e.t)}  ${medLabel(e.med)}: ${e.text}`);
    }
    for (const c of d.checkins) lines.push(`  ${fmtTime(c.time)}  ${partName(c.time)} check-in: ${checkinSummary(c)}`);
    if (d.water) lines.push(`  Water: ${fmtMl(d.water)}`);
    if (d.exercise.length) lines.push(`  Exercise: ${exerciseSummary(d.exercise)}`);
    for (const j of d.notes) {
      const feeling = j.feeling ? `Feeling ${FEELINGS[j.feeling - 1][2].toLowerCase()}. ` : '';
      lines.push(`  Note: ${feeling}${j.text}`.trimEnd());
    }
  }
  lines.push('', '"Not recorded" means the dose was not checked off in the app; it may still have been taken.');
  return lines.join('\n');
}

async function shareReport(r) {
  const text = reportText(r);
  try {
    if (navigator.share) {
      await navigator.share({ title: 'Medication report', text });
      return;
    }
    await navigator.clipboard.writeText(text);
    toast('Report copied. Paste it into a message or email.');
  } catch (e) {
    if (e?.name !== 'AbortError') toast('Couldn’t share the report on this device.', true);
  }
}

// ---------- usage chart ----------

const SVGNS = 'http://www.w3.org/2000/svg';
function svg(tag, attrs = {}, ...kids) {
  const el = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid != null && kid !== false) el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

// The 8 colors go to the medicines taken most often in the report's period (set by reportColors); the rest share gray.
function medColor(med) {
  const i = S.medColors?.get(med.id);
  return i != null ? `var(--series-${i + 1})` : 'var(--series-other)';
}
function reportColors(r) {
  const counts = new Map();
  for (const l of S.state.logs) {
    if (l.status === 'taken' && l.date >= r.from && l.date <= r.end && (!r.med || l.med_id === r.med.id)) counts.set(l.med_id, (counts.get(l.med_id) || 0) + 1);
  }
  const name = (id) => S.state.meds.find((m) => m.id === id)?.name || '';
  const ranked = [...counts].sort((a, b) => b[1] - a[1] || name(a[0]).localeCompare(name(b[0]))).slice(0, 8);
  S.medColors = new Map(ranked.map(([id], i) => [id, i]));
}
const byAdded = (a, b) => a.id - b.id;

function takenEntries(day, med) {
  return S.state.logs
    .filter((l) => l.date === day && l.status === 'taken' && (!med || l.med_id === med.id))
    .map((log) => ({ log, med: S.state.meds.find((m) => m.id === log.med_id) }))
    .filter((x) => x.med)
    .map((x) => ({ ...x, time: doseTime(x.log), pills: pillsOf(x.log, x.med) }));
}

// A tap-to-show tooltip positioned in % of the chart area; tapping the same mark again hides it.
function chartTip() {
  const tip = h('div', { class: 'chart-tip', role: 'status', hidden: true });
  let tipFor = null;
  const showTip = (key, xPct, yPct, ...content) => {
    if (tipFor === key) { tip.hidden = true; tipFor = null; return; }
    tipFor = key;
    tip.replaceChildren(...content.flat(Infinity).filter(Boolean));
    tip.classList.toggle('below', yPct < 45);
    tip.hidden = false;
    tip.style.left = `${Math.min(Math.max(xPct, 18), 82)}%`;
    tip.style.top = `${yPct}%`;
  };
  return { tip, showTip };
}

const swatch = (med) =>h('i', { class: 'swatch', style: `background:${medColor(med)}` });

function usageChart(r) {
  const R = S.report;
  const days = [];
  for (let i = R.days - 1; i >= 0; i--) days.push(addDays(r.end, -i));
  const perDay = days.map((day) => ({ day, entries: takenEntries(day, r.med) }));

  const wrap = h('div', { class: 'card chart' });
  const { tip, showTip } = chartTip();

  const totalsByMed = new Map();
  for (const d of perDay) for (const e of d.entries) totalsByMed.set(e.med, (totalsByMed.get(e.med) || 0) + e.pills);

  const W = 340;
  let chart;
  if (R.days === 1) {
    // One day: a lane per medication, a dot at each dose's time.
    const day = r.end;
    const entries = perDay[0].entries;
    const unlogged = doseSlots(day)
      .filter((s) => (!r.med || s.med.id === r.med.id) && !s.log && slotStatus(s, day, r.now) === 'missed');
    const skipped = doseSlots(day).filter((s) => (!r.med || s.med.id === r.med.id) && s.log?.status === 'skipped');
    const lanes = [...new Set([...entries, ...unlogged, ...skipped].map((e) => e.med))].sort(byAdded);
    if (!lanes.length) return h('div', { class: 'card' }, h('p', { class: 'muted center' }, 'Nothing recorded on this day.'));

    const ml = 10, mr = 10, laneH = 38, mt = 4, mb = 22;
    const H = mt + lanes.length * laneH + mb;
    const pw = W - ml - mr;
    const x = (t) => { const [hh, mm] = t.split(':').map(Number); return ml + ((hh * 60 + mm) / 1440) * pw; };
    const grid = [0, 6, 12, 18, 24].map((hr) => {
      const gx = ml + (hr / 24) * pw;
      return [
        svg('line', { x1: gx, x2: gx, y1: mt, y2: H - mb, class: 'grid' }),
        svg('text', { x: gx, y: H - 6, class: 'axis', 'text-anchor': hr === 0 ? 'start' : hr === 24 ? 'end' : 'middle' },
          ['12 AM', '6 AM', '12 PM', '6 PM', '12 AM'][hr / 6]),
      ];
    });
    const nowMark = day === r.now.date
      ? svg('line', { x1: x(r.now.time), x2: x(r.now.time), y1: mt, y2: H - mb, class: 'now-line' }) : null;

    const laneEls = lanes.map((med, j) => {
      const top = mt + j * laneH;
      const cy = top + 26;
      const marks = [];
      for (const s of [...unlogged, ...skipped].filter((s) => s.med === med)) {
        const missed = !s.log;
        marks.push(svg('circle', { cx: x(s.t), cy, r: 6, class: missed ? 'ring missed' : 'ring' }));
        marks.push(svg('circle', { cx: x(s.t), cy, r: 16, class: 'hit', onclick: () => showTip(`${med.id}${s.t}`, (x(s.t) / W) * 100, ((cy - 12) / H) * 100,
          h('strong', {}, `${fmtTime(s.t)} · ${med.name}`), h('span', {}, missed ? 'Not recorded' : 'Skipped')) }));
      }
      for (const e of entries.filter((e) => e.med === med)) {
        const cx = x(e.time);
        marks.push(svg('circle', { cx, cy, r: 7, fill: medColor(med), class: 'dose-dot' }));
        if (e.pills !== 1 || (med.unit || 'pill') !== 'pill') {
          marks.push(svg('text', { x: cx + 10, y: cy + 3.5, class: 'dot-label' },
            (med.unit || 'pill') === 'pill' ? `×${fmtCount(e.pills)}` : amountText(e.pills, med)));
        }
        marks.push(svg('circle', { cx, cy, r: 16, class: 'hit', onclick: () => showTip(`${e.log.id}`, (cx / W) * 100, ((cy - 12) / H) * 100,
          h('strong', {}, `${fmtTime(e.time)} · ${medLabel(med)}`), h('span', {}, `${amountText(e.pills, med)}${e.log.logged_by ? ` · ${e.log.logged_by}` : ''}`)) }));
      }
      return svg('g', {},
        svg('text', { x: ml, y: top + 12, class: 'lane-label' }, medLabel(med)),
        svg('line', { x1: ml, x2: W - mr, y1: cy, y2: cy, class: 'track' }),
        marks);
    });
    chart = svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', class: 'chart-svg',
      'aria-label': `Doses on ${fmtDate(day)}: ${lanes.map((m) => `${m.name} ${amountText(totalsByMed.get(m) || 0, m)}`).join(', ')}` },
    grid, nowMark, laneEls);
  }

  // Several days: for each day, one bar per medication side by side, every bar starting from zero.
  // Each medication keeps the same position within the day so it's easy to follow across days.
  // Medicines measured in different units (pills, mL, ...) get separate charts, never one shared scale.
  const barChart = (meds) => {
    const { tip, showTip } = chartTip();
    const unit = meds[0].unit || 'pill';
    const ml = 26, mr = 4, mt = 16, mb = 22, H = 200;
    const pw = W - ml - mr, ph = H - mt - mb;
    const amounts = perDay.map((d) => meds.map((m) => d.entries.filter((e) => e.med === m).reduce((n, e) => n + e.pills, 0)));
    const stacked = days.length > 14 && meds.length > 1;
    const maxV = Math.max(1, ...(stacked ? amounts.map((row) => row.reduce((a, b) => a + b, 0)) : amounts.flat()));
    const stepV = [1, 2, 5, 10, 20, 50, 100].find((v) => maxV / v <= 4) || 100;
    const topV = Math.ceil(maxV / stepV) * stepV;
    const y = (v) => mt + ph - (v / topV) * ph;
    const band = pw / days.length;
    const gap = meds.length > 1 && band / meds.length > 6 ? 2 : 0; // 2px surface gap between neighboring bars
    const groupW = Math.min(band * 0.8, meds.length * 18);
    const bw = Math.max(1.5, (groupW - gap * (meds.length - 1)) / meds.length);
    const showValues = days.length <= 7 && bw >= 9;

    const grid = [];
    for (let v = 0; v <= topV; v += stepV) {
      grid.push(svg('line', { x1: ml, x2: W - mr, y1: y(v), y2: y(v), class: v ? 'grid' : 'baseline' }));
      grid.push(svg('text', { x: ml - 6, y: y(v) + 3.5, class: 'axis', 'text-anchor': 'end' }, v));
    }
    const every = axisEvery(days.length);
    const bars = perDay.map((d, i) => {
      const gx = ml + band * i + (band - groupW) / 2;
      const cx = ml + band * i + band / 2;
      const parts = [];
      if (stacked) {
        const sw = Math.max(2, band * 0.7);
        let acc = 0;
        meds.forEach((m, k) => {
          const v = amounts[i][k];
          if (!v) return;
          parts.push(svg('rect', { x: cx - sw / 2, y: y(acc + v), width: sw, height: Math.max(0.5, y(acc) - y(acc + v)), fill: medColor(m), class: 'stack-seg' }));
          acc += v;
        });
      }
      if (!stacked) meds.forEach((m, k) => {
        const v = amounts[i][k];
        if (!v) return;
        const x0 = gx + k * (bw + gap);
        const yTop = y(v);
        const hgt = y(0) - yTop;
        const rad = Math.min(4, bw / 2, hgt);
        parts.push(svg('path', { fill: medColor(m),
          d: `M${x0},${yTop + hgt} V${yTop + rad} Q${x0},${yTop} ${x0 + rad},${yTop} H${x0 + bw - rad} Q${x0 + bw},${yTop} ${x0 + bw},${yTop + rad} V${yTop + hgt} Z` }));
        if (showValues) parts.push(svg('text', { x: x0 + bw / 2, y: yTop - 4, class: 'bar-label', 'text-anchor': 'middle' }, fmtCount(v)));
      });
      const fromEnd = days.length - 1 - i;
      if (fromEnd % every === 0) {
        parts.push(svg('text', { x: cx, y: H - 6, class: 'axis', 'text-anchor': axisAnchor(i, days.length) },
          days.length <= 7 ? DAY_NAMES[weekday(d.day)] : `${Number(d.day.slice(5, 7))}/${Number(d.day.slice(8))}`));
      }
      const taken = meds.map((m, k) => [m, amounts[i][k]]).filter(([, v]) => v);
      const peak = Math.max(0, ...amounts[i]);
      parts.push(svg('rect', { x: ml + band * i, y: mt, width: band, height: ph, class: 'hit', onclick: () => showTip(d.day, (cx / W) * 100, (Math.max(y(peak) - 8, 40) / H) * 100,
        h('strong', {}, fmtDate(d.day, { weekday: 'short', month: 'short', day: 'numeric' })),
        taken.length
          ? taken.map(([m, v]) => h('span', { class: 'tip-row' }, swatch(m), `${medLabel(m)}: ${amountText(v, m)}`))
          : h('span', {}, 'Nothing taken')) }));
      return svg('g', {}, parts);
    });
    const unitName = UNIT_NAMES[unit][1];
    return h('div', { class: 'chart-area' },
      units.length > 1 ? h('p', { class: 'chart-sub' }, `${unit === 'mL' ? unitName : unitName[0].toUpperCase() + unitName.slice(1)} per day`) : null,
      svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', class: 'chart-svg',
        'aria-label': `${unitName} taken per day, ${shortDate(days[0])} to ${shortDate(r.end)}` }, grid, bars),
      tip);
  };

  const legend = h('div', { class: 'legend' }, [...totalsByMed.entries()].sort((a, b) => byAdded(a[0], b[0])).map(([m, n]) =>
    h('span', { class: 'legend-item' }, swatch(m), h('span', {}, m.name), h('span', { class: 'muted' }, amountText(n, m)))));
  if (!totalsByMed.size && R.days !== 1) {
    return h('div', { class: 'card' }, h('p', { class: 'muted center' }, 'No doses checked off in this period yet.'));
  }
  const takenMeds = [...totalsByMed.keys()].sort(byAdded);
  const units = Object.keys(UNIT_NAMES).filter((u) => takenMeds.some((m) => (m.unit || 'pill') === u));
  const areas = R.days === 1
    ? [h('div', { class: 'chart-area' }, chart, tip)]
    : units.map((u) => barChart(takenMeds.filter((m) => (m.unit || 'pill') === u)));
  wrap.append(...[totalsByMed.size ? legend : null, ...areas].filter(Boolean),
    h('p', { class: 'hint no-print' }, R.days === 1 ? 'Tap a dot for details. Hollow rings are doses not taken.' : `Tap a day for details.${days.length > 14 && totalsByMed.size > 1 ? ' Each bar is one day, stacked by medicine (the colours above). To follow one medicine, pick it at the top.' : ''}`));
  return wrap;
}

// Pain ratings on a fixed 0–10 scale: through one day, or each day's range and average.
function painChart(r) {
  const R = S.report;
  const days = [];
  for (let i = R.days - 1; i >= 0; i--) days.push(addDays(r.end, -i));
  const ratings = (S.state.pain || []).filter((p) => p.date >= days[0] && p.date <= r.end).sort(byWhen);
  if (!ratings.length) {
    return h('div', { class: 'card' }, h('p', { class: 'muted center' }, 'No pain ratings in this period. Rate pain from the Today screen.'));
  }

  const { tip, showTip } = chartTip();
  const W = 340, ml = 26, mr = 8, mt = 12, mb = 22, H = 170;
  const pw = W - ml - mr, ph = H - mt - mb;
  const y = (v) => mt + ph - (v / 10) * ph;
  const grid = [0, 5, 10].flatMap((v) => [
    svg('line', { x1: ml, x2: W - mr, y1: y(v), y2: y(v), class: v ? 'grid' : 'baseline' }),
    svg('text', { x: ml - 6, y: y(v) + 3.5, class: 'axis', 'text-anchor': 'end' }, v),
  ]);
  const ratingLine = (p) => h('span', {}, `${fmtTime(p.time)}: ${p.score} · ${painWord(p.score)}${p.note ? ` – ${p.note}` : ''}`);

  let marks;
  if (R.days === 1) {
    const x = (t) => { const [hh, mm] = t.split(':').map(Number); return ml + ((hh * 60 + mm) / 1440) * pw; };
    const ticks = [0, 6, 12, 18, 24].map((hr) => svg('text', {
      x: ml + (hr / 24) * pw, y: H - 6, class: 'axis', 'text-anchor': hr === 0 ? 'start' : hr === 24 ? 'end' : 'middle',
    }, ['12 AM', '6 AM', '12 PM', '6 PM', '12 AM'][hr / 6]));
    marks = [
      ticks,
      ratings.length > 1 ? svg('polyline', { class: 'pain-line', points: ratings.map((p) => `${x(p.time)},${y(p.score)}`).join(' ') }) : null,
      ratings.map((p) => [
        svg('circle', { cx: x(p.time), cy: y(p.score), r: 5, class: 'pain-dot' }),
        ratings.length <= 12 ? svg('text', { x: x(p.time), y: y(p.score) - 9, class: 'bar-label', 'text-anchor': 'middle' }, p.score) : null,
        svg('circle', { cx: x(p.time), cy: y(p.score), r: 14, class: 'hit', onclick: () => showTip(`p${p.id}`, (x(p.time) / W) * 100, ((y(p.score) - 10) / H) * 100,
          h('strong', {}, `${fmtTime(p.time)} · Pain ${p.score} of 10`), h('span', {}, painWord(p.score)),
          p.note ? h('span', {}, p.note) : null, p.created_by ? h('span', { class: 'muted' }, `Rated by ${p.created_by}`) : null) }),
      ]),
    ];
  } else {
    const band = pw / days.length;
    const every = axisEvery(days.length);
    const perDay = days.map((day) => {
      const list = ratings.filter((p) => p.date === day);
      const scores = list.map((p) => p.score);
      return { day, list, min: Math.min(...scores), max: Math.max(...scores), avg: scores.reduce((a, b) => a + b, 0) / (scores.length || 1) };
    });
    const cx = (i) => ml + band * i + band / 2;
    const withData = perDay.map((d, i) => ({ ...d, i })).filter((d) => d.list.length);
    marks = [
      withData.length > 1 ? svg('polyline', { class: 'pain-line', points: withData.map((d) => `${cx(d.i)},${y(d.avg)}`).join(' ') }) : null,
      perDay.map((d, i) => [
        d.list.length > 1 ? svg('line', { x1: cx(i), x2: cx(i), y1: y(d.min), y2: y(d.max), class: 'pain-range' }) : null,
        d.list.length ? svg('circle', { cx: cx(i), cy: y(d.avg), r: 4.5, class: 'pain-dot' }) : null,
        d.list.length && days.length <= 14
          ? svg('text', { x: cx(i), y: y(d.max) - 8, class: 'bar-label', 'text-anchor': 'middle' }, fmtCount(Math.round(d.avg * 10) / 10)) : null,
        (days.length - 1 - i) % every === 0 ? svg('text', { x: cx(i), y: H - 6, class: 'axis', 'text-anchor': axisAnchor(i, days.length) },
          days.length <= 7 ? DAY_NAMES[weekday(d.day)] : `${Number(d.day.slice(5, 7))}/${Number(d.day.slice(8))}`) : null,
        svg('rect', { x: ml + band * i, y: mt, width: band, height: ph, class: 'hit', onclick: () => showTip(d.day, (cx(i) / W) * 100,
          ((d.list.length ? y(d.max) - 10 : mt + ph / 2) / H) * 100,
          h('strong', {}, fmtDate(d.day, { weekday: 'short', month: 'short', day: 'numeric' })),
          d.list.length ? [
            h('span', {}, `Average ${fmtCount(Math.round(d.avg * 10) / 10)} · Highest ${d.max}`),
            d.list.slice(0, 6).map(ratingLine),
            d.list.length > 6 ? h('span', { class: 'muted' }, `+${d.list.length - 6} more`) : null,
          ] : h('span', {}, 'No ratings')) }),
      ]),
    ];
  }

  const avgAll = ratings.reduce((a, p) => a + p.score, 0) / ratings.length;
  const chart = svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', class: 'chart-svg',
    'aria-label': `Pain ratings, 0 to 10. ${ratings.length} ratings, average ${avgAll.toFixed(1)}, highest ${Math.max(...ratings.map((p) => p.score))}.` },
  grid, marks);
  return h('div', { class: 'card chart' },
    h('p', { class: 'muted small' }, `${ratings.length} rating${ratings.length === 1 ? '' : 's'} · average ${fmtCount(Math.round(avgAll * 10) / 10)} · highest ${Math.max(...ratings.map((p) => p.score))}`),
    h('div', { class: 'chart-area' }, chart, tip),
    h('p', { class: 'hint no-print' }, R.days === 1 ? 'Tap a dot for details.' : 'Dot = that day’s average, line = lowest to highest. Tap a day for details.'));
}

// Water in mL: a running total through one day, or a bar per day, each against the daily goal.
function waterChart(r) {
  const R = S.report;
  const days = [];
  for (let i = R.days - 1; i >= 0; i--) days.push(addDays(r.end, -i));
  const totals = days.map(waterTotal);
  if (!totals.some(Boolean)) {
    return h('div', { class: 'card' }, h('p', { class: 'muted center' }, 'No water logged in this period. Log it from the Today screen.'));
  }

  const { tip, showTip } = chartTip();
  const goal = S.state.waterGoal || 0;
  const W = 340, ml = 34, mr = 8, mt = 14, mb = 22, H = 170;
  const pw = W - ml - mr, ph = H - mt - mb;
  const single = R.days === 1;
  const entries = single ? waterOn(r.end) : [];
  const maxV = Math.max(goal, single ? totals[0] : Math.max(...totals), 250);
  const stepV = [250, 500, 1000, 2000].find((v) => maxV / v <= 4) || 2000;
  const topV = Math.ceil(maxV / stepV) * stepV;
  const y = (v) => mt + ph - (v / topV) * ph;
  const grid = [];
  for (let v = 0; v <= topV; v += stepV) {
    grid.push(svg('line', { x1: ml, x2: W - mr, y1: y(v), y2: y(v), class: v ? 'grid' : 'baseline' }));
    grid.push(svg('text', { x: ml - 6, y: y(v) + 3.5, class: 'axis', 'text-anchor': 'end' }, v >= 1000 ? `${v / 1000}L` : v));
  }
  const goalLine = goal ? [
    svg('line', { x1: ml, x2: W - mr, y1: y(goal), y2: y(goal), class: 'goal-line' }),
  ] : null;

  let marks;
  if (single) {
    const x = (t) => { const [hh, mm] = t.split(':').map(Number); return ml + ((hh * 60 + mm) / 1440) * pw; };
    let run = 0;
    const pts = [[x('00:00'), y(0)]];
    const dots = entries.map((w) => {
      pts.push([x(w.time), y(run)]);
      run += w.ml;
      pts.push([x(w.time), y(run)]);
      const at = run;
      return [
        svg('circle', { cx: x(w.time), cy: y(at), r: 4.5, class: 'water-dot' }),
        svg('circle', { cx: x(w.time), cy: y(at), r: 14, class: 'hit', onclick: () => showTip(`w${w.id}`, (x(w.time) / W) * 100, ((y(at) - 10) / H) * 100,
          h('strong', {}, `${fmtTime(w.time)} · +${fmtMl(w.ml)}`), w.label ? h('span', {}, w.label) : null, h('span', { class: 'muted' }, `${fmtMl(at)} so far`)) }),
      ];
    });
    const endX = r.end === r.now.date ? x(r.now.time) : x('23:59');
    pts.push([endX, y(run)]);
    marks = [
      [0, 6, 12, 18, 24].map((hr) => svg('text', { x: ml + (hr / 24) * pw, y: H - 6, class: 'axis', 'text-anchor': hr === 0 ? 'start' : hr === 24 ? 'end' : 'middle' },
        ['12 AM', '6 AM', '12 PM', '6 PM', '12 AM'][hr / 6])),
      svg('polyline', { class: 'water-line', points: pts.map((p) => p.join(',')).join(' ') }),
      dots,
    ];
  } else {
    const band = pw / days.length;
    const bw = Math.max(2, Math.min(22, band * 0.6));
    const every = axisEvery(days.length);
    marks = days.map((day, i) => {
      const v = totals[i];
      const cx = ml + band * i + band / 2;
      const x0 = cx - bw / 2;
      const yTop = y(v);
      const hgt = y(0) - yTop;
      const rad = Math.min(4, bw / 2, hgt);
      return [
        v ? svg('path', { class: 'water-bar',
          d: `M${x0},${yTop + hgt} V${yTop + rad} Q${x0},${yTop} ${x0 + rad},${yTop} H${x0 + bw - rad} Q${x0 + bw},${yTop} ${x0 + bw},${yTop + rad} V${yTop + hgt} Z` }) : null,
        v && days.length <= 7 ? svg('text', { x: cx, y: yTop - 4, class: 'bar-label', 'text-anchor': 'middle' }, v >= 1000 ? `${(v / 1000).toFixed(1)}L` : v) : null,
        (days.length - 1 - i) % every === 0 ? svg('text', { x: cx, y: H - 6, class: 'axis', 'text-anchor': axisAnchor(i, days.length) },
          days.length <= 7 ? DAY_NAMES[weekday(day)] : `${Number(day.slice(5, 7))}/${Number(day.slice(8))}`) : null,
        svg('rect', { x: ml + band * i, y: mt, width: band, height: ph, class: 'hit', onclick: () => showTip(day, (cx / W) * 100, (Math.max(yTop - 8, 40) / H) * 100,
          h('strong', {}, fmtDate(day, { weekday: 'short', month: 'short', day: 'numeric' })),
          h('span', {}, v ? `${fmtMl(v)}${goal ? ` · ${Math.round((v / goal) * 100)}% of goal` : ''}` : 'Nothing logged'),
          v ? h('span', { class: 'muted' }, `${waterOn(day).length} drinks`) : null) }),
      ];
    });
  }

  const logged = totals.filter(Boolean);
  const avg = logged.reduce((a, b) => a + b, 0) / logged.length;
  const chart = svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', class: 'chart-svg',
    'aria-label': single ? `Water on ${fmtDate(r.end)}: ${fmtMl(totals[0])}` : `Water per day, average ${fmtMl(avg)}` }, grid, goalLine, marks);
  return h('div', { class: 'card chart' },
    h('p', { class: 'muted small' }, single
      ? `${fmtMl(totals[0])} in ${entries.length} drink${entries.length === 1 ? '' : 's'}${goal ? ` · goal ${fmtMl(goal)}` : ''}`
      : `Average ${fmtMl(avg)} a day (days with water logged)${goal ? ` · goal ${fmtMl(goal)}` : ''}`),
    h('div', { class: 'chart-area' }, chart, tip),
    h('p', { class: 'hint no-print' }, single ? 'The line climbs with each drink. Tap a dot for details.' : 'Tap a day for details. The dashed line is the daily goal.'));
}

// Sleep score per night (0–10), from the morning check-ins. Each bar is on the morning it was given.
function sleepChart(r) {
  const R = S.report;
  const days = [];
  for (let i = R.days - 1; i >= 0; i--) days.push(addDays(r.end, -i));
  const score = (d) => { const c = (S.state.checkins || []).filter((x) => x.date === d && x.symptoms.sleep_score != null).sort(byWhen).at(-1); return c ? c.symptoms.sleep_score : null; };
  const vals = days.map(score);
  const got = vals.filter((v) => v != null);
  if (!got.length) {
    return h('div', { class: 'card' }, h('p', { class: 'muted center' }, R.days === 1 ? 'No sleep score this morning. It’s the first question in the morning check-in.' : 'No sleep scores in this period. It’s the first question in the morning check-in.'));
  }
  if (R.days === 1) {
    const v = got[0];
    return h('div', { class: 'card sleep-one' }, h('span', { class: `sleep-big lv-${sleepLevel(v)}` }, `${v}/10`), h('span', {}, `${sleepWord(v)} · last night`));
  }
  const { tip, showTip } = chartTip();
  const W = 340, ml = 26, mr = 8, mt = 14, mb = 22, H = 150;
  const pw = W - ml - mr, ph = H - mt - mb;
  const y = (v) => mt + ph - (v / 10) * ph;
  const grid = [0, 5, 10].flatMap((v) => [svg('line', { x1: ml, x2: W - mr, y1: y(v), y2: y(v), class: v ? 'grid' : 'baseline' }),
    svg('text', { x: ml - 6, y: y(v) + 3.5, class: 'axis', 'text-anchor': 'end' }, v)]);
  const band = pw / days.length;
  const bw = Math.max(2, Math.min(22, band * 0.6));
  const every = axisEvery(days.length);
  const marks = days.map((day, i) => {
    const v = vals[i];
    const cx = ml + band * i + band / 2;
    const yTop = y(v ?? 0), hgt = y(0) - yTop;
    return [
      v != null ? svg('rect', { x: cx - bw / 2, y: v ? yTop : y(0) - 2, width: bw, height: v ? hgt : 2, rx: Math.min(4, bw / 2), class: `sleep-bar${v <= 4 ? ' low' : ''}` }) : null,
      v != null && days.length <= 14 ? svg('text', { x: cx, y: yTop - 4, class: 'bar-label', 'text-anchor': 'middle' }, v) : null,
      (days.length - 1 - i) % every === 0 ? svg('text', { x: cx, y: H - 6, class: 'axis', 'text-anchor': axisAnchor(i, days.length) },
        days.length <= 7 ? DAY_NAMES[weekday(day)] : `${Number(day.slice(5, 7))}/${Number(day.slice(8))}`) : null,
      svg('rect', { x: ml + band * i, y: mt, width: band, height: ph, class: 'hit', onclick: () => showTip(day, (cx / W) * 100, (Math.max(yTop - 8, 40) / H) * 100,
        h('strong', {}, `Night before ${fmtDate(day, { weekday: 'short', month: 'short', day: 'numeric' })}`),
        h('span', {}, v != null ? `${v}/10 · ${sleepWord(v)}` : 'No score')) }),
    ];
  });
  const avgV = got.reduce((a, b) => a + b, 0) / got.length;
  return h('div', { class: 'card chart' },
    h('p', { class: 'muted small' }, `Average ${avgV.toFixed(1)}/10 over ${got.length} night${got.length === 1 ? '' : 's'} · ${got.filter((v) => v <= 4).length} poor (4 or less)`),
    h('div', { class: 'chart-area' }, svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', class: 'chart-svg', 'aria-label': `Sleep score per night, average ${avgV.toFixed(1)} out of 10` }, grid, marks), tip),
    h('p', { class: 'hint no-print' }, 'Each bar is the night before that morning (0 = terrible, 10 = great). Red bars are 4 or less. Tap a day for details.'));
}

// "30 min (Walk 20, Yoga 10)"
function exerciseSummary(list) {
  const total = list.reduce((a, x) => a + x.minutes, 0);
  const by = new Map();
  for (const x of list) by.set(x.activity || 'Exercise', (by.get(x.activity || 'Exercise') || 0) + x.minutes);
  return by.size > 1 ? `${fmtMin(total)} (${[...by].map(([a, m]) => `${a} ${m}`).join(', ')})` : `${fmtMin(total)} ${[...by.keys()][0].toLowerCase()}`;
}

// Exercise minutes: sessions laid out across one day, or a bar per day against the daily goal.
function exerciseChart(r) {
  const R = S.report;
  const days = [];
  for (let i = R.days - 1; i >= 0; i--) days.push(addDays(r.end, -i));
  const totals = days.map(exerciseTotal);
  if (!totals.some(Boolean)) {
    return h('div', { class: 'card' }, h('p', { class: 'muted center' }, 'No exercise logged in this period. Log it from the Today screen.'));
  }
  const { tip, showTip } = chartTip();
  const goal = S.state.exerciseGoal || 0;
  const W = 340;
  let chart;

  if (R.days === 1) {
    // One bar per session at the time it started; taller = longer (minutes written on top).
    const ml = 10, mr = 10, mt = 22, H = 130, base = H - 24, maxH = base - mt - 6;
    const pw = W - ml - mr;
    const x = (t) => { const [hh, mm] = t.split(':').map(Number); return ml + ((hh * 60 + mm) / 1440) * pw; };
    const sessions = exerciseOn(r.end);
    const topM = Math.max(30, ...sessions.map((e) => e.minutes));
    const laneY = base;
    // Sessions at the same or nearly the same time sit side by side instead of on top of each other.
    const w = 10, gap = 28; // room for the "10m" label
    const xs = [];
    for (const s of sessions) xs.push(Math.max(Math.min(W - mr - w, Math.max(ml, x(s.time) - w / 2)), xs.length ? xs.at(-1) + gap : -Infinity));
    for (let i = xs.length - 1; i >= 0; i--) xs[i] = Math.min(xs[i], i === xs.length - 1 ? W - mr - w : xs[i + 1] - gap);
    chart = svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', class: 'chart-svg',
      'aria-label': `Exercise on ${fmtDate(r.end)}: ${exerciseSummary(exerciseOn(r.end))}` },
    [0, 6, 12, 18, 24].map((hr) => [
      svg('line', { x1: ml + (hr / 24) * pw, x2: ml + (hr / 24) * pw, y1: mt - 6, y2: base, class: 'grid' }),
      svg('text', { x: ml + (hr / 24) * pw, y: H - 6, class: 'axis', 'text-anchor': hr === 0 ? 'start' : hr === 24 ? 'end' : 'middle' },
        ['12 AM', '6 AM', '12 PM', '6 PM', '12 AM'][hr / 6]),
    ]),
    svg('line', { x1: ml, x2: W - mr, y1: base, y2: base, class: 'baseline' }),
    sessions.map((s, i) => {
      const x0 = xs[i];
      const bh = Math.max(4, (s.minutes / topM) * maxH);
      return [
        svg('rect', { x: x0, y: base - bh, width: w, height: bh, rx: 3, class: 'exercise-bar' }),
        svg('text', { x: x0 + w / 2, y: base - bh - 5, class: 'bar-label', 'text-anchor': 'middle' }, `${s.minutes}m`),
        svg('rect', { x: x0 - 10, y: mt - 6, width: w + 20, height: base - mt + 6, class: 'hit', onclick: () => showTip(`x${s.id}`, ((x0 + w / 2) / W) * 100, ((base - bh) / H) * 100,
          h('strong', {}, `${fmtTime(s.time)} · ${fmtMin(s.minutes)}`), h('span', {}, s.activity || 'Exercise'),
          s.note ? h('span', {}, s.note) : null, s.created_by ? h('span', { class: 'muted' }, s.created_by) : null) }),
      ];
    }));
  } else {
    const ml = 30, mr = 8, mt = 14, mb = 22, H = 170;
    const pw = W - ml - mr, ph = H - mt - mb;
    const maxV = Math.max(goal, ...totals, 10);
    const stepV = [10, 15, 30, 60, 120].find((v) => maxV / v <= 4) || 120;
    const topV = Math.ceil(maxV / stepV) * stepV;
    const y = (v) => mt + ph - (v / topV) * ph;
    const band = pw / days.length;
    const bw = Math.max(2, Math.min(22, band * 0.6));
    const every = axisEvery(days.length);
    const grid = [];
    for (let v = 0; v <= topV; v += stepV) {
      grid.push(svg('line', { x1: ml, x2: W - mr, y1: y(v), y2: y(v), class: v ? 'grid' : 'baseline' }));
      grid.push(svg('text', { x: ml - 6, y: y(v) + 3.5, class: 'axis', 'text-anchor': 'end' }, v));
    }
    chart = svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', class: 'chart-svg',
      'aria-label': `Exercise minutes per day, ${shortDate(days[0])} to ${shortDate(r.end)}` },
    grid,
    goal ? [
      svg('line', { x1: ml, x2: W - mr, y1: y(goal), y2: y(goal), class: 'goal-line' }),
    ] : null,
    days.map((day, i) => {
      const v = totals[i];
      const cx = ml + band * i + band / 2;
      const x0 = cx - bw / 2;
      const yTop = y(v);
      const hgt = y(0) - yTop;
      const rad = Math.min(4, bw / 2, hgt);
      return [
        v ? svg('path', { class: 'exercise-bar',
          d: `M${x0},${yTop + hgt} V${yTop + rad} Q${x0},${yTop} ${x0 + rad},${yTop} H${x0 + bw - rad} Q${x0 + bw},${yTop} ${x0 + bw},${yTop + rad} V${yTop + hgt} Z` }) : null,
        // A thin line between sessions, so two walks show as two pieces of the day's bar.
        exerciseOn(day).slice(0, -1).map((_, k, arr) => {
          const upTo = exerciseOn(day).slice(0, k + 1).reduce((n, x) => n + x.minutes, 0);
          return svg('line', { x1: x0, x2: x0 + bw, y1: y(upTo), y2: y(upTo), class: 'session-split' });
        }),
        v && days.length <= 14 ? svg('text', { x: cx, y: yTop - 4, class: 'bar-label', 'text-anchor': 'middle' }, v) : null,
        (days.length - 1 - i) % every === 0 ? svg('text', { x: cx, y: H - 6, class: 'axis', 'text-anchor': axisAnchor(i, days.length) },
          days.length <= 7 ? DAY_NAMES[weekday(day)] : `${Number(day.slice(5, 7))}/${Number(day.slice(8))}`) : null,
        svg('rect', { x: ml + band * i, y: mt, width: band, height: ph, class: 'hit', onclick: () => showTip(day, (cx / W) * 100, (Math.max(yTop - 8, 40) / H) * 100,
          h('strong', {}, fmtDate(day, { weekday: 'short', month: 'short', day: 'numeric' })),
          h('span', {}, v ? `${exerciseSummary(exerciseOn(day))} · ${exerciseOn(day).length} session${exerciseOn(day).length === 1 ? '' : 's'}` : 'No exercise logged'),
          v ? exerciseOn(day).map((x) => h('span', { class: 'muted' }, `${fmtTime(x.time)} · ${x.activity || 'Exercise'} ${fmtMin(x.minutes)}`)) : null) }),
      ];
    }));
  }

  const active = totals.filter(Boolean);
  return h('div', { class: 'card chart' },
    h('p', { class: 'muted small' }, R.days === 1
      ? `${exerciseSummary(exerciseOn(r.end))} · ${exerciseOn(r.end).length} session${exerciseOn(r.end).length === 1 ? '' : 's'}${goal ? ` · goal ${fmtMin(goal)}` : ''}`
      : `${fmtMin(active.reduce((a, b) => a + b, 0))} total · active ${active.length} of ${days.length} days${goal ? ` · goal ${fmtMin(goal)} a day` : ''}`),
    h('div', { class: 'chart-area' }, chart, tip),
    h('p', { class: 'hint no-print' }, R.days === 1 ? 'Each bar is one session, placed at the time it started (sessions at the same time sit side by side); taller means longer. Tap it for details.' : 'Tap a day for details. The dashed line is the daily goal.'));
}

// Weight over the period: each day's last reading, joined by a line, with the change from first to last.
function weightChart(r) {
  const R = S.report;
  const days = [];
  for (let i = R.days - 1; i >= 0; i--) days.push(addDays(r.end, -i));
  const all = (S.state.weights || []).filter((w) => w.date >= days[0] && w.date <= r.end).sort(byWhen);
  if (!all.length) {
    return h('div', { class: 'card' }, h('p', { class: 'muted center' }, 'No weights in this period. Log them from the Today screen.'));
  }
  const perDay = days.map((day, i) => ({ i, w: all.filter((w) => w.date === day).at(-1) })).filter((p) => p.w);
  const first = perDay[0].w, last = perDay.at(-1).w;
  const lossPct = ((first.kg - last.kg) / first.kg) * 100;
  const { tip, showTip } = chartTip();
  const W = 340, ml = 38, mr = 8, mt = 12, mb = 22, H = 150;
  const pw = W - ml - mr, ph = H - mt - mb;
  const vals = perDay.map((p) => toWeightUnit(p.w.kg));
  const step = weightUnit() === 'lb' ? 5 : 2;
  const lo = Math.floor((Math.min(...vals) - 1) / step) * step, hi = Math.ceil((Math.max(...vals) + 1) / step) * step;
  const y = (kg) => mt + ph - ((toWeightUnit(kg) - lo) / (hi - lo)) * ph;
  const band = pw / days.length;
  const cx = (i) => ml + band * i + band / 2;
  const every = axisEvery(days.length);
  const grid = [];
  for (let v = lo; v <= hi; v += step) {
    grid.push(svg('line', { x1: ml, x2: W - mr, y1: mt + ph - ((v - lo) / (hi - lo)) * ph, y2: mt + ph - ((v - lo) / (hi - lo)) * ph, class: 'grid' }));
    grid.push(svg('text', { x: ml - 6, y: mt + ph - ((v - lo) / (hi - lo)) * ph + 3.5, class: 'axis', 'text-anchor': 'end' }, String(v)));
  }
  const marks = [
    days.map((day, i) => ((days.length - 1 - i) % every === 0 ? svg('text', { x: cx(i), y: H - 6, class: 'axis', 'text-anchor': axisAnchor(i, days.length) },
      days.length <= 7 ? DAY_NAMES[weekday(day)] : `${Number(day.slice(5, 7))}/${Number(day.slice(8))}`) : null)),
    perDay.length > 1 ? svg('polyline', { class: 'temp-line', points: perDay.map((p) => `${cx(p.i)},${y(p.w.kg)}`).join(' ') }) : null,
    perDay.map((p) => [
      svg('circle', { cx: cx(p.i), cy: y(p.w.kg), r: 4.5, class: 'temp-dot' }),
      svg('circle', { cx: cx(p.i), cy: y(p.w.kg), r: 14, class: 'hit', onclick: () => showTip(p.w.date, (cx(p.i) / W) * 100, ((y(p.w.kg) - 10) / H) * 100,
        h('strong', {}, `${fmtWeight(p.w.kg)} · ${shortDate(p.w.date)} ${fmtTime(p.w.time)}`), p.w.note ? h('span', {}, p.w.note) : null) }),
    ]),
  ];
  return h('div', { class: 'card chart' },
    h('p', { class: `muted small${lossPct >= 5 ? ' fever-text' : ''}` },
      perDay.length > 1 ? `${fmtWeight(first.kg)} on ${shortDate(first.date)} → ${fmtWeight(last.kg)} on ${shortDate(last.date)}: ${weightChange(first.kg, last.kg)}` : `${fmtWeight(last.kg)} on ${shortDate(last.date)}`),
    h('div', { class: 'chart-area' }, svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', class: 'chart-svg', 'aria-label': `Weight, latest ${fmtWeight(last.kg)}` }, grid, marks), tip),
    h('p', { class: 'hint no-print' }, `Each dot is that day’s last weight in ${weightUnit()}. Tap a dot for details.`));
}

// Readings newest first, one shade per day (alternating), so each day's readings read as one group.
function dayStripedRows(shown, cells) {
  const shade = new Map();
  for (const v of shown) if (!shade.has(v.date)) shade.set(v.date, shade.size % 2);
  const firstOfDay = new Set(shown.filter((v, i) => i === 0 || shown[i - 1].date !== v.date));
  return shown.map((v) => h('tr', { class: `${shade.get(v.date) ? 'day-alt' : 'day-base'}${firstOfDay.has(v) && v !== shown[0] ? ' day-start' : ''}` },
    h('td', {}, S.report.days === 1 ? fmtTime(v.time) : firstOfDay.has(v) ? h('span', {}, h('strong', {}, shortDate(v.date)), ` ${fmtTime(v.time)}`) : h('span', { class: 'same-day' }, fmtTime(v.time))),
    cells(v)));
}

// Blood pressure, heart rate and oxygen as a table of readings (how doctors usually read a BP log).
function vitalsTable(r) {
  const R = S.report;
  const from = addDays(r.end, -(R.days - 1));
  const list = (S.state.vitals || []).filter((v) => v.date >= from && v.date <= r.end).sort(byWhen).reverse();
  if (!list.length) {
    return h('div', { class: 'card' }, h('p', { class: 'muted center' }, 'No readings in this period. Log them from the Today screen.'));
  }
  const shown = list.slice(0, 20);
  const bad = (cond) => (cond ? 'fever-text' : '');
  return h('div', { class: 'card chart' },
    h('p', { class: 'muted small' }, vitalsSummary(list).join(' · ')),
    h('table', { class: 'med-table vitals-table' },
      h('thead', {}, h('tr', {}, ['When', 'BP', 'Heart rate', 'Oxygen'].map((t) => h('th', {}, t)))),
      h('tbody', {}, dayStripedRows(shown, (v) => [
        h('td', { class: bad(v.systolic != null && (v.systolic >= 180 || v.diastolic >= 120 || v.systolic < 90)) }, v.systolic != null ? `${v.systolic}/${v.diastolic}` : '–'),
        h('td', { class: bad(v.pulse != null && (v.pulse > 120 || v.pulse < 50)) }, v.pulse ?? '–'),
        h('td', { class: bad(v.spo2 != null && v.spo2 < 92) }, v.spo2 != null ? `${v.spo2}%` : '–')]))),
    list.length > shown.length ? h('p', { class: 'hint' }, `Latest ${shown.length} of ${list.length} readings. The day by day log has them all.`) : null);
}

// "BP average 124/78 (110/70 to 150/95)", "Heart rate average 78 (62 to 104)", "Oxygen lowest 94%"
function vitalsSummary(list) {
  const out = [];
  const avg = (xs) => Math.round(xs.reduce((a, b) => a + b, 0) / xs.length);
  const bp = list.filter((v) => v.systolic != null);
  if (bp.length) {
    const hi = bp.reduce((a, b) => (b.systolic > a.systolic ? b : a)), lo = bp.reduce((a, b) => (b.systolic < a.systolic ? b : a));
    out.push(`BP ${bp.length > 1 ? `average ${avg(bp.map((v) => v.systolic))}/${avg(bp.map((v) => v.diastolic))} (${lo.systolic}/${lo.diastolic} to ${hi.systolic}/${hi.diastolic})` : `${bp[0].systolic}/${bp[0].diastolic}`}`);
  }
  const hr = list.filter((v) => v.pulse != null).map((v) => v.pulse);
  if (hr.length) out.push(`Heart rate ${hr.length > 1 ? `average ${avg(hr)} (${Math.min(...hr)} to ${Math.max(...hr)})` : hr[0]}`);
  const o2 = list.filter((v) => v.spo2 != null).map((v) => v.spo2);
  if (o2.length) out.push(`Oxygen ${o2.length > 1 ? `lowest ${Math.min(...o2)}%` : `${o2[0]}%`}`);
  return out;
}

// Temperature readings against the fever line: through one day, or each day's highest.
function tempChart(r) {
  const R = S.report;
  const days = [];
  for (let i = R.days - 1; i >= 0; i--) days.push(addDays(r.end, -i));
  const readings = (S.state.temps || []).filter((t) => t.date >= days[0] && t.date <= r.end).sort(byWhen);
  if (!readings.length) {
    return h('div', { class: 'card' }, h('p', { class: 'muted center' }, 'No temperatures in this period. Log them from the Today screen.'));
  }
  const { tip, showTip } = chartTip();
  const fever = feverF();
  const W = 340, ml = 34, mr = 8, mt = 12, mb = 22, H = 160;
  const pw = W - ml - mr, ph = H - mt - mb;
  // The scale is drawn in the display unit; y() takes a stored °F value.
  const shown = readings.map((t) => toUnit(t.temp_f));
  const [minD, maxD, stepD] = useC() ? [35.5, 39, 1] : [96, 102, 2];
  const lo = Math.min(minD, Math.floor(Math.min(...shown)));
  const hi = Math.max(maxD, Math.ceil(Math.max(...shown)));
  const yd = (v) => mt + ph - ((v - lo) / (hi - lo)) * ph;
  const y = (f) => yd(toUnit(f));
  const grid = [];
  for (let v = Math.ceil(lo / stepD) * stepD; v <= hi; v += stepD) {
    grid.push(svg('line', { x1: ml, x2: W - mr, y1: yd(v), y2: yd(v), class: 'grid' }));
    grid.push(svg('text', { x: ml - 6, y: yd(v) + 3.5, class: 'axis', 'text-anchor': 'end' }, `${v}°`));
  }
  grid.push(svg('line', { x1: ml, x2: W - mr, y1: y(fever), y2: y(fever), class: 'fever-line' }));
  const dot = (t, cx, key) => [
    svg('circle', { cx, cy: y(t.temp_f), r: 4.5, class: t.temp_f >= fever || t.chills ? 'temp-dot fever' : 'temp-dot' }),
    svg('circle', { cx, cy: y(t.temp_f), r: 14, class: 'hit', onclick: () => showTip(key, (cx / W) * 100, ((y(t.temp_f) - 10) / H) * 100,
      h('strong', {}, `${fmtTemp(t.temp_f)} · ${shortDate(t.date)} ${fmtTime(t.time)}`),
      t.temp_f >= fever ? h('span', {}, 'Fever') : null, t.chills ? h('span', {}, 'Shaking chills') : null,
      t.note ? h('span', {}, t.note) : null) }),
  ];

  let marks;
  if (R.days === 1) {
    const x = (tm) => { const [hh, mm] = tm.split(':').map(Number); return ml + ((hh * 60 + mm) / 1440) * pw; };
    marks = [
      [0, 6, 12, 18, 24].map((hr) => svg('text', { x: ml + (hr / 24) * pw, y: H - 6, class: 'axis', 'text-anchor': hr === 0 ? 'start' : hr === 24 ? 'end' : 'middle' },
        ['12 AM', '6 AM', '12 PM', '6 PM', '12 AM'][hr / 6])),
      readings.length > 1 ? svg('polyline', { class: 'temp-line', points: readings.map((t) => `${x(t.time)},${y(t.temp_f)}`).join(' ') }) : null,
      readings.map((t) => dot(t, x(t.time), `t${t.id}`)),
    ];
  } else {
    const band = pw / days.length;
    const every = axisEvery(days.length);
    const peaks = days.map((day, i) => {
      const list = readings.filter((t) => t.date === day);
      return list.length ? { i, t: list.reduce((a, b) => (b.temp_f > a.temp_f ? b : a)) } : null;
    }).filter(Boolean);
    const cx = (i) => ml + band * i + band / 2;
    marks = [
      days.map((day, i) => ((days.length - 1 - i) % every === 0 ? svg('text', { x: cx(i), y: H - 6, class: 'axis', 'text-anchor': axisAnchor(i, days.length) },
        days.length <= 7 ? DAY_NAMES[weekday(day)] : `${Number(day.slice(5, 7))}/${Number(day.slice(8))}`) : null)),
      peaks.length > 1 ? svg('polyline', { class: 'temp-line', points: peaks.map((p) => `${cx(p.i)},${y(p.t.temp_f)}`).join(' ') }) : null,
      peaks.map((p) => dot(p.t, cx(p.i), p.t.date)),
    ];
  }
  const fevers = readings.filter((t) => t.temp_f >= fever || t.chills);
  const newest = [...readings].reverse();
  const listed = newest.slice(0, 20);
  const tempTable = h('table', { class: 'med-table vitals-table temp-table' },
    h('thead', {}, h('tr', {}, ['When', 'Temperature', 'Notes'].map((t) => h('th', {}, t)))),
    h('tbody', {}, dayStripedRows(listed, (t) => [
      h('td', { class: t.temp_f >= fever || t.chills ? 'fever-text' : '' }, h('strong', {}, fmtTemp(t.temp_f))),
      h('td', { class: 'muted' }, [t.temp_f >= fever ? 'Fever' : null, t.chills ? 'Shaking chills' : null, t.note || null].filter(Boolean).join(' · ') || '')])));
  return h('div', { class: 'card chart' },
    h('p', { class: `muted small${fevers.length ? ' fever-text' : ''}` },
      `${readings.length} reading${readings.length === 1 ? '' : 's'} · highest ${fmtTemp(Math.max(...readings.map((t) => t.temp_f)))} · ${fevers.length ? `${fevers.length} at or above ${fmtTemp(fever)} or with chills` : 'no fevers'}`),
    h('div', { class: 'chart-area' }, svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', class: 'chart-svg',
      'aria-label': `Temperatures, highest ${fmtTemp(Math.max(...readings.map((t) => t.temp_f)))}, ${fevers.length} fevers` }, grid, marks), tip),
    h('p', { class: 'hint no-print' }, R.days === 1 ? `Red dots are ${fmtTemp(fever)} or higher. Tap a dot for details.`
      : `Each dot is that day’s highest reading; the red line is ${fmtTemp(fever)}.`),
    tempTable,
    newest.length > listed.length ? h('p', { class: 'hint' }, `Latest ${listed.length} of ${newest.length} readings. The day by day log has them all.`) : null);
}

// A grid of how bad each symptom was (darker = worse), from the daily check-ins.
// Up to a month: one column per day. Longer: one column per week (the worst that week), so it stays readable on a phone.
function symptomChart(r) {
  const R = S.report;
  const days = [];
  for (let i = R.days - 1; i >= 0; i--) days.push(addDays(r.end, -i));
  const all = (S.state.checkins || []).filter((c) => c.date >= days[0] && c.date <= r.end);
  if (!all.length) {
    return h('div', { class: 'card' }, h('p', { class: 'muted center' }, 'No check-ins in this period. Do one from the Today screen.'));
  }
  const weekly = days.length > 31;
  const byPart = days.length === 1; // one day: morning, afternoon and evening side by side
  // Columns of days; weeks end on the report's last day.
  const cols = [];
  if (byPart) for (const [k] of CHECKIN_PARTS) cols.push(Object.assign([days[0]], { part: k }));
  else if (weekly) for (let end = days.length; end > 0; end -= 7) cols.unshift(days.slice(Math.max(0, end - 7), end));
  else for (const d of days) cols.push([d]);
  const colName = (col) => (col.part ? CHECKIN_PARTS.find(([k]) => k === col.part)[2] : col.length === 1 ? shortDate(col[0]) : `${shortDate(col[0])} – ${shortDate(col.at(-1))}`);
  const inCol = (col, c) => col.includes(c.date) && (!col.part || checkinPart(c.time) === col.part);
  const worst = (col, key) => {
    const vals = all.filter((c) => inCol(col, c) && c.symptoms[key] != null).map((c) => c.symptoms[key]);
    return vals.length ? Math.max(...vals) : null;
  };
  const rows = [['fatigue'], ['dizzy'], ['breath'], ['nausea'], ['bowels'], ['numbness']];
  const SHORT = { fatigue: 'Tiredness', numbness: 'Numbness', nausea: 'Nausea', breath: 'Breathless', dizzy: 'Dizzy', bowels: 'Bowels' };
  const cell = (col, key) => {
    if (key === 'bowels') {
      const vals = all.filter((c) => inCol(col, c) && c.symptoms.bowels).map((c) => c.symptoms.bowels);
      const off = vals.filter((v) => v !== 'normal');
      // The most common problem in the column, if any.
      const v = off.length ? off.sort((a, b) => off.filter((x) => x === b).length - off.filter((x) => x === a).length)[0] : vals.at(-1);
      const level = { constipated: 2, diarrhea: 2, none: 1 }[v] || 0;
      const what = !vals.length ? 'not recorded' : off.length ? `${choiceLabel('bowels', v)}${weekly ? ` (${off.length} day${off.length === 1 ? '' : 's'})` : ''}` : 'Normal';
      return h('span', { class: `sx-cell${v ? ` sx-${level}` : ' sx-none'}`, title: `${colName(col)}: ${what}` },
        v && v !== 'normal' ? choiceLabel('bowels', v)[0] : '');
    }
    const v = worst(col, key);
    return h('span', { class: `sx-cell${v == null ? ' sx-none' : ` sx-${v}`}`, title: `${colName(col)}: ${v == null ? 'not recorded' : `${weekly ? 'worst ' : ''}${SCALE[v].toLowerCase()}`}` });
  };
  const n = cols.length;
  const every = n <= 9 ? 1 : n <= 14 ? 2 : 7;
  const label = (col, i) => {
    if (col.part) return CHECKIN_PARTS.find(([k]) => k === col.part)[2];
    if ((n - 1 - i) % every) return '';
    if (weekly) return `${Number(col[0].slice(5, 7))}/${Number(col[0].slice(8))}`;
    return n <= 7 ? DAY_NAMES[weekday(col[0])][0] : `${Number(col[0].slice(8))}`;
  };
  return h('div', { class: 'card chart' },
    h('p', { class: 'muted small' }, `${all.length} check-in${all.length === 1 ? '' : 's'} · ${byPart ? 'morning, afternoon and evening' : weekly ? 'worst each week (the date is the start of the week)' : 'worst each day'}`),
    h('div', { class: `sx-grid${n > 14 ? ' dense' : ''}`, style: `grid-template-columns: 7.5em repeat(${n}, 1fr)` },
      rows.map(([key]) => [h('span', { class: 'sx-label' }, SHORT[key]), cols.map((c) => cell(c, key))]),
      h('span'), cols.map((c, i) => h('span', { class: 'sx-day' }, label(c, i)))),
    h('div', { class: 'sx-legend' }, SCALE.map((w, i) => h('span', {}, h('i', { class: `sx-cell sx-${i}` }), w)),
      h('span', {}, h('i', { class: 'sx-cell sx-none' }), 'No check-in')),
    h('p', { class: 'muted small' }, 'Bowels: C = constipated, D = diarrhea, N = no bowel movement.'));
}

// ---------- symptom summary (report) ----------

// Everything about how she felt from `from` to `end`, in numbers the summary card and share text both use.
function symptomStats(from, end) {
  const inRange = (x) => x.date >= from && x.date <= end;
  const days = [];
  for (let d = from; d <= end; d = addDays(d, 1)) days.push(d);
  const checkins = (S.state.checkins || []).filter(inRange).sort(byWhen);
  const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  // The same length of time just before, to say better or worse.
  const prevFrom = addDays(from, -days.length), prevEnd = addDays(from, -1);
  const prev = (S.state.checkins || []).filter((c) => c.date >= prevFrom && c.date <= prevEnd);
  const symptoms = SYMPTOMS.map(([key, label]) => {
    const got = checkins.filter((c) => c.symptoms[key] != null);
    const vals = got.map((c) => c.symptoms[key]);
    if (!vals.length) return { key, label: label.split(' (')[0], n: 0 };
    const top = got.reduce((a, c) => (c.symptoms[key] >= a.symptoms[key] ? c : a));
    const was = avg(prev.filter((c) => c.symptoms[key] != null).map((c) => c.symptoms[key]));
    const now = avg(vals);
    // Counted in days (there can be up to three check-ins a day).
    const dayWorst = new Map();
    for (const c of got) dayWorst.set(c.date, Math.max(dayWorst.get(c.date) ?? 0, c.symptoms[key]));
    const dw = [...dayWorst.values()];
    const part = Object.fromEntries(CHECKIN_PARTS.map(([k]) => [k, avg(got.filter((c) => checkinPart(c.time) === k).map((c) => c.symptoms[key]))]));
    return {
      key, label: label.split(' (')[0], n: dw.length, had: dw.filter((v) => v > 0).length, bad: dw.filter((v) => v >= 2).length,
      worst: top.symptoms[key], worstDay: top.date, latest: vals.at(-1), avg: now, part, got,
      trend: was == null || days.length === 1 ? null : now - was >= 0.5 ? 'worse' : was - now >= 0.5 ? 'better' : 'same',
    };
  });
  const POOR = { sleep: ['poor', 'very_poor'], appetite: ['poor', 'very_poor'], mood: ['low', 'very_low'] };
  const choices = CHOICES.map(([key, label]) => {
    const vals = checkins.map((c) => c.symptoms[key]).filter(Boolean);
    // Counted in days: a day counts once for each answer given that day.
    const perDay = new Map();
    for (const c of checkins) if (c.symptoms[key]) perDay.set(c.date, new Set([...(perDay.get(c.date) || []), c.symptoms[key]]));
    const counts = {};
    for (const set of perDay.values()) for (const v of set) counts[v] = (counts[v] || 0) + 1;
    const poor = key === 'bowels' ? 0 : [...perDay.values()].filter((set) => [...set].some((v) => POOR[key].includes(v))).length;
    return { key, label, n: perDay.size, counts, poor, latest: vals.at(-1) };
  }).filter((x) => x.n);
  const areas = new Map();
  for (const c of checkins) for (const a of c.areas) areas.set(a, (areas.get(a) || 0) + 1);
  const flags = new Map();
  for (const c of checkins) for (const f of c.flags) flags.set(f, [...(flags.get(f) || []), c.date]);
  const pain = (S.state.pain || []).filter(inRange);
  const sleepList = checkins.filter((c) => c.symptoms.sleep_score != null);
  const sleep = sleepList.length ? { list: sleepList, n: sleepList.length, avg: avg(sleepList.map((c) => c.symptoms.sleep_score)),
    low: sleepList.reduce((a, c) => (c.symptoms.sleep_score <= a.symptoms.sleep_score ? c : a)),
    was: avg(prev.filter((c) => c.symptoms.sleep_score != null).map((c) => c.symptoms.sleep_score)) } : null;
  const eps = (S.state.episodes || []).filter(inRange);
  const episodes = [...new Set(eps.map((e) => e.name))].map((name) => {
    const list = eps.filter((e) => e.name === name);
    const timed = list.filter((e) => e.ended_at && !noLength(e));
    return { name, list: list.sort(byWhen), n: list.length, major: list.filter((e) => e.severity === 'major').length,
      mins: timed.reduce((a, e) => a + epMinutes(e), 0), longest: timed.length ? Math.max(...timed.map(epMinutes)) : 0 };
  }).sort((a, b) => b.n - a.n);
  return {
    from, end, days, checkins, checkinDays: new Set(checkins.map((c) => c.date)).size, symptoms, choices,
    areas: [...areas].sort((a, b) => b[1] - a[1]), flags: [...flags], episodes, sleep,
    pain: pain.length ? { list: pain.sort(byWhen), n: pain.length, avg: avg(pain.map((p) => p.score)), max: pain.reduce((a, p) => (p.score >= a.score ? p : a)) } : null,
  };
}

// Short, plain sentences: one per thing, worst first.
function symptomLines(x) {
  const one = x.days.length === 1;
  const dayName = (d) => (one ? '' : ` (${fmtDate(d, { weekday: 'short', month: 'short', day: 'numeric' })})`);
  const out = [];
  const at = (list, what) => list.map((c) => [c.date, c.time, what(c)]);
  for (const [f, dates] of x.flags) out.push({ warn: true, items: at(x.checkins.filter((c) => c.flags.includes(f)), () => f), label: '⚠️ Warning sign', text: `${f}${one ? '' : ` · ${dates.length} day${dates.length === 1 ? '' : 's'}`}` });
  if (x.sleep) {
    const sl = x.sleep, lowN = sl.low.symptoms.sleep_score;
    const trend = sl.was == null || one ? null : sl.avg - sl.was >= 1 ? 'better' : sl.was - sl.avg >= 1 ? 'worse' : 'same';
    out.push({ label: 'Sleep', level: sleepLevel(one ? lowN : sl.avg), trend,
      items: at(sl.list, (c) => `${c.symptoms.sleep_score}/10 · ${sleepWord(c.symptoms.sleep_score).toLowerCase()}`),
      text: one ? `${lowN}/10 last night · ${sleepWord(lowN).toLowerCase()}`
        : `average ${sl.avg.toFixed(1)}/10 over ${sl.n} night${sl.n === 1 ? '' : 's'} · worst ${lowN}/10${dayName(sl.low.date)}` });
  }
  const seen = x.symptoms.filter((s) => s.n).sort((a, b) => b.worst - a.worst || b.had - a.had);
  for (const s of seen) {
    if (!s.had) continue;
    // One day with more than one check-in: how it changed, e.g. "None in the morning → Severe in the evening".
    const through = one && s.got.length > 1 && new Set(s.got.map((c) => c.symptoms[s.key])).size > 1
      ? s.got.map((c) => `${SCALE[c.symptoms[s.key]]} ${partName(c.time).toLowerCase()}`).join(' → ') : null;
    out.push({ label: s.label, level: s.worst, trend: s.trend, items: at(x.checkins.filter((c) => c.symptoms[s.key] > 0), (c) => `${partName(c.time)} · ${SCALE[c.symptoms[s.key]]}`),
      text: one ? through || SCALE[s.worst] : `${s.had} of ${s.n} day${s.n === 1 ? '' : 's'} · worst ${SCALE[s.worst].toLowerCase()}${dayName(s.worstDay)}` });
  }
  // Over several days: a symptom that's clearly worse later in the day (or earlier), on average.
  if (!one) {
    const shifts = seen.map((s) => {
      const m = s.part.morning, e = s.part.evening ?? s.part.afternoon;
      if (m == null || e == null || Math.abs(e - m) < 1) return null;
      return `${s.label}: ${SCALE[Math.round(m)].toLowerCase()} in the morning → ${SCALE[Math.round(e)].toLowerCase()} ${s.part.evening != null ? 'in the evening' : 'in the afternoon'}`;
    }).filter(Boolean);
    if (shifts.length) out.push({ label: 'Through the day', level: null, text: `${shifts.join(' · ')} (on average)` });
  }
  if (x.pain) out.push({ label: 'Pain', items: at(x.pain.list, (p) => `${p.score}/10 · ${painWord(p.score)}${p.note ? ` · ${p.note}` : ''}`), level: x.pain.max.score >= 7 ? 3 : x.pain.max.score >= 4 ? 2 : x.pain.max.score ? 1 : 0,
    text: `${x.pain.n} rating${x.pain.n === 1 ? '' : 's'} · average ${x.pain.avg.toFixed(1)}/10 · worst ${x.pain.max.score}/10${dayName(x.pain.max.date)}` });
  if (x.areas.length) out.push({ label: 'Where it hurt', items: at(x.checkins.filter((c) => c.areas.length), (c) => c.areas.join(', ')), text: x.areas.slice(0, 4).map(([a, n]) => (one ? a : `${a} ${n}×`)).join(', ') });
  for (const e of x.episodes) {
    out.push({ label: `${e.name} episodes`, level: e.major ? 3 : 1,
      items: at(e.list, (ep) => `${ep.severity === 'major' ? 'Major' : 'Minor'} · ${lengthText(ep)}${ep.area ? ` · ${ep.area}` : ''}${ep.note ? ` · ${ep.note}` : ''}`),
      text: `${e.n} time${e.n === 1 ? '' : 's'}${e.major ? ` (${e.major} major)` : ''}${e.longest ? ` · longest ${fmtLength(e.longest)}` : ''}` });
  }
  for (const c of x.choices) {
    if (c.key === 'bowels') {
      const off = ['constipated', 'diarrhea', 'none'].filter((k) => c.counts[k]);
      out.push({ label: 'Bowels', level: off.length ? 1 : 0, items: one ? [] : at(x.checkins.filter((ch) => off.includes(ch.symptoms.bowels)), (ch) => choiceLabel('bowels', ch.symptoms.bowels)),
        text: one ? choiceLabel('bowels', c.latest) : off.length ? off.map((k) => `${choiceLabel('bowels', k)} ${c.counts[k]} day${c.counts[k] === 1 ? '' : 's'}`).join(', ') : 'Normal' });
    } else {
      out.push({ label: c.label, level: c.poor ? 1 : 0, items: one ? [] : at(x.checkins.filter((ch) => ch.symptoms[c.key]), (ch) => choiceLabel(c.key, ch.symptoms[c.key])),
        text: one ? choiceLabel(c.key, c.latest) : c.poor ? `${POOR_WORD[c.key]} on ${c.poor} of ${c.n} days` : `Fine (${choiceLabel(c.key, c.latest).toLowerCase()} lately)` });
    }
  }
  const none = x.symptoms.filter((s) => s.n && !s.had).map((s) => s.label);
  if (none.length) out.push({ label: 'None', level: 0, text: none.join(', ') });
  return out;
}
const POOR_WORD = { sleep: "Poor or very poor", appetite: "Poor or very poor", mood: "Low or very low" };

function symptomSummaryCard(r) {
  const x = symptomStats(r.from, r.end);
  const lines = symptomLines(x);
  const one = x.days.length === 1;
  if (!x.checkins.length && !lines.length) {
    return h('div', { class: 'card' }, h('p', { class: 'muted center' },
      one ? 'Nothing logged about symptoms on this day.' : 'No symptoms logged in this period. Do a check-in from the Today screen.'));
  }
  const TREND = { worse: ['↑ Worse', 'worse'], better: ['↓ Better', 'better'], same: ['Same', 'same'] };
  return h('div', { class: 'card sx-summary' },
    h('p', { class: 'muted small' }, one ? (x.checkins.length ? `From ${x.checkins.length === 1 ? 'the check-in' : `${x.checkins.length} check-ins`} and anything logged this day · tap a line to see the times` : 'No check-in this day · tap a line to see the times')
      : `Check-ins on ${x.checkinDays} of ${x.days.length} days${x.symptoms.some((s) => s.trend) ? ` · arrows compare with the ${x.days.length} days before` : ''} · tap a line to see each day`),
    h('ul', { class: 'sx-lines' }, lines.map((l) => {
      const row = [
        l.level != null ? h('i', { class: `sx-dot sx-${l.level}`, 'aria-hidden': 'true' }) : h('i', { class: 'sx-dot blank', 'aria-hidden': 'true' }),
        h('span', { class: 'sx-what' }, h('strong', {}, l.label), h('span', {}, l.text)),
        l.trend && TREND[l.trend] ? h('span', { class: `sx-trend ${TREND[l.trend][1]}` }, TREND[l.trend][0]) : null,
      ];
      if (!l.items?.length) return h('li', { class: `sx-line${l.warn ? ' warn' : ''}` }, row);
      // Tap the line to see each time it was logged; stays open when the page redraws.
      const key = `${l.label}|${l.text}`;
      const open = (S.report.sxOpen ||= new Set()).has(key);
      return h('li', { class: `sx-item${l.warn ? ' warn' : ''}` },
        h('details', { open, ontoggle: (e) => { e.target.open ? S.report.sxOpen.add(key) : S.report.sxOpen.delete(key); } },
          h('summary', { class: 'sx-line' }, row, h('span', { class: 'sx-chev', 'aria-hidden': 'true' }, '›')),
          h('ul', { class: 'sx-times' }, [...l.items].reverse().map(([d, t, what]) => h('li', {},
            h('span', { class: 'sx-when' }, one ? fmtTime(t) : `${fmtDate(d, { weekday: 'short', month: 'short', day: 'numeric' })} · ${fmtTime(t)}`),
            h('span', {}, what))))));
    })));
}

function symptomText(r) {
  const x = symptomStats(r.from, r.end);
  const lines = symptomLines(x);
  if (!lines.length) return [];
  return ['', `Symptom summary${x.days.length === 1 ? '' : ` (check-ins on ${x.checkinDays} of ${x.days.length} days)`}`,
    ...lines.map((l) => `  ${l.label.replace('⚠️ ', '')}: ${l.text}${l.trend && l.trend !== 'same' ? ` (${l.trend} than the period before)` : ''}`)];
}

// ---------- "since last visit" summary ----------

function lastVisitDate(now) {
  return S.state.appts.filter((a) => wallMs(a.at.slice(0, 10), a.at.slice(11)) < now.ms).map((a) => a.at.slice(0, 10)).sort().at(-1) || null;
}

// Everything a doctor asks about, boiled down for the period from `start` to today.
function buildVisit(start, now) {
  const days = [];
  for (let d = start; d <= now.date; d = addDays(d, 1)) days.push(d);
  const inRange = (x) => x.date >= start && x.date <= now.date;
  const fever = feverF();
  const isNight = (t) => t < '06:00';

  const temps = (S.state.temps || []).filter(inRange).sort(byWhen);
  const checkins = (S.state.checkins || []).filter(inRange).sort(byWhen);
  const pain = (S.state.pain || []).filter(inRange).sort(byWhen);
  const episodes = (S.state.episodes || []).filter(inRange);
  const bowel = (S.state.bowel || []).filter(inRange).sort(byWhen);
  const vitals = (S.state.vitals || []).filter(inRange).sort(byWhen);
  const weights = [...(S.state.weights || [])].sort(byWhen);
  const alerts = [
    ...temps.filter((t) => t.temp_f >= fever || t.chills).map((t) => ({ date: t.date, time: t.time,
      text: `${t.temp_f >= fever ? `Fever ${fmtTemp(t.temp_f)}` : `${fmtTemp(t.temp_f)}`}${t.chills ? ' with shaking chills' : ''}` })),
    ...checkins.filter((c) => c.flags.length).map((c) => ({ date: c.date, time: c.time, text: c.flags.join('; ') })),
    ...bowel.filter((b) => b.blood || b.black).map((b) => ({ date: b.date, time: b.time, text: `Bowel movement with ${b.black ? 'black/tarry stool' : 'blood'}` })),
    ...vitals.filter((v) => vitalWarnings(v).length).map((v) => ({ date: v.date, time: v.time, text: vitalWarnings(v).join('; ') })),
  ].sort(byWhen);

  const avg = (xs) => xs.reduce((a, b) => a + b, 0) / (xs.length || 1);
  let painTrend = null;
  if (pain.length >= 4) {
    const half = Math.floor(pain.length / 2);
    const diff = avg(pain.slice(half).map((p) => p.score)) - avg(pain.slice(0, half).map((p) => p.score));
    painTrend = diff >= 1 ? 'getting worse' : diff <= -1 ? 'improving' : 'about the same';
  }
  const areaCounts = new Map();
  for (const c of checkins) for (const a of c.areas) areaCounts.set(a, (areaCounts.get(a) || 0) + 1);

  // As-needed and extra doses, per medicine.
  const extras = S.state.logs.filter((l) => inRange(l) && l.status === 'taken' && l.time.length === 8);
  const prn = [...new Set(extras.map((l) => l.med_id))].map((id) => {
    const med = S.state.meds.find((m) => m.id === id);
    if (!med) return null;
    const mine = extras.filter((l) => l.med_id === id);
    const perDay = days.map((d) => mine.filter((l) => l.date === d).reduce((n, l) => n + pillsOf(l, med), 0));
    return {
      med, doses: mine.length, amount: mine.reduce((n, l) => n + pillsOf(l, med), 0),
      perDay: avg(perDay), maxDay: Math.max(...perDay), night: mine.filter((l) => isNight(doseTime(l))).length,
    };
  }).filter(Boolean).sort((a, b) => b.doses - a.doses);

  let scheduled = 0, taken = 0, missed = 0;
  for (const d of days) {
    for (const s of doseSlots(d)) {
      const st = slotStatus(s, d, now);
      if (st === 'upcoming') continue;
      scheduled++;
      if (st === 'taken') taken++;
      if (st === 'missed') missed++;
    }
  }

  const symptoms = SYMPTOMS.map(([key, label]) => {
    const vals = checkins.filter((c) => c.symptoms[key] != null).map((c) => c.symptoms[key]);
    return vals.length ? { label: label.split(' (')[0], worst: Math.max(...vals), latest: vals.at(-1), bad: vals.filter((v) => v >= 2).length } : null;
  }).filter(Boolean);
  const choiceCounts = CHOICES.map(([key, label]) => {
    const counts = {};
    for (const c of checkins) if (c.symptoms[key]) counts[c.symptoms[key]] = (counts[c.symptoms[key]] || 0) + 1;
    return { key, label, counts };
  }).filter((x) => Object.keys(x.counts).length);

  const waterDays = days.map(waterTotal).filter(Boolean);
  const exDays = days.map(exerciseTotal);

  return {
    start, days, alerts, temps, checkins, vitals, sleepScores: checkins.filter((c) => c.symptoms.sleep_score != null).map((c) => c.symptoms.sleep_score),
    weight: weights.length ? (() => {
      const last = weights.at(-1);
      const atStart = [...weights].reverse().find((w) => w.date <= start) || weights.find(inRange);
      const months3 = weights.find((w) => w.date >= addDays(now.date, -90));
      return { last, atStart: atStart && atStart !== last ? atStart : null, months3: months3 && months3 !== last && months3 !== atStart ? months3 : null };
    })() : null,
    pain: pain.length ? {
      n: pain.length, avg: avg(pain.map((p) => p.score)), max: pain.reduce((a, b) => (b.score >= a.score ? b : a)),
      trend: painTrend, night: pain.filter((p) => isNight(p.time)).length,
      areas: [...areaCounts].sort((a, b) => b[1] - a[1]),
    } : null,
    prn, scheduled, taken, missed, symptoms, choiceCounts,
    bowel: bowel.length ? (() => {
      const dates = [...new Set(bowel.map((b) => b.date))];
      let gap = 0;
      for (let i = 1; i < dates.length; i++) gap = Math.max(gap, Math.round((Date.parse(dates[i]) - Date.parse(dates[i - 1])) / 864e5) - 1);
      const since = Math.round((Date.parse(now.date) - Date.parse(dates.at(-1))) / 864e5);
      const groups = { hard: 0, normal: 0, loose: 0 };
      for (const b of bowel) if (b.type) groups[stoolGroup(b.type)]++;
      return { n: bowel.length, days: dates.length, gap: Math.max(gap, since), since, groups, strain: bowel.filter((b) => b.strain).length };
    })() : null,
    episodes: [...new Set(episodes.map((e) => e.name))].map((name) => {
      const list = episodes.filter((e) => e.name === name);
      const ended = list.filter((e) => e.ended_at && !noLength(e)).map(epMinutes);
      return {
        name, n: list.length, major: list.filter((e) => e.severity === 'major').length,
        night: list.filter((e) => isNight(e.time)).length,
        avg: ended.length ? avg(ended) : null, longest: ended.length ? Math.max(...ended) : null,
      };
    }).sort((a, b) => b.n - a.n),
    water: waterDays.length ? { avg: avg(waterDays), days: waterDays.length } : null,
    exercise: { total: exDays.reduce((a, b) => a + b, 0), active: exDays.filter(Boolean).length },
    notes: S.state.journal.filter(inRange).slice(0, 6),
  };
}

const round1 = (n) => fmtCount(Math.round(n * 10) / 10);

// The summary as plain lines, shared by the screen, Share and print.
function visitSections(v) {
  const s = [];
  s.push(['Fevers and warning signs', v.alerts.length
    ? v.alerts.map((a) => `${shortDate(a.date)} ${fmtTime(a.time)}: ${a.text}`)
    : [`No fevers (${fmtTemp(feverF())} or higher) or warning signs logged.`], v.alerts.length ? 'alert' : '']);
  if (v.pain) {
    s.push(['Pain (0–10)', [
      `${v.pain.n} ratings, average ${round1(v.pain.avg)}, highest ${v.pain.max.score} (${shortDate(v.pain.max.date)} ${fmtTime(v.pain.max.time)})`,
      v.pain.trend ? `Trend: ${v.pain.trend}` : null,
      v.pain.night ? `Rated during the night (12–6 AM): ${v.pain.night} time${v.pain.night === 1 ? '' : 's'}` : null,
      v.pain.areas.length ? `Where: ${v.pain.areas.map(([a, n]) => `${a} (${n})`).join(', ')}` : null,
    ].filter(Boolean)]);
  }
  if (v.episodes.length) {
    s.push(['Symptom episodes', v.episodes.map((x) => `${x.name}: ${x.n} time${x.n === 1 ? '' : 's'}`
      + `${x.major ? ` (${x.major} major)` : ''}${x.avg != null ? `, usually about ${fmtLength(x.avg)}, longest ${fmtLength(x.longest)}` : ''}`
      + `${x.night ? `, ${x.night} at night` : ''}`)]);
  }
  if (v.bowel) {
    const g = v.bowel.groups;
    s.push(['Bowel movements', [
      `${v.bowel.n} on ${v.bowel.days} of ${v.days.length} days; ${v.bowel.gap ? `longest stretch without one: ${v.bowel.gap} day${v.bowel.gap === 1 ? '' : 's'}` : 'at least one every day'}${v.bowel.since ? ` (last one ${v.bowel.since} day${v.bowel.since === 1 ? '' : 's'} ago)` : ''}`,
      g.hard + g.normal + g.loose ? `Type: hard ${g.hard}, normal ${g.normal}, loose ${g.loose}` : null,
      v.bowel.strain ? `Straining or pain: ${v.bowel.strain} time${v.bowel.strain === 1 ? '' : 's'}` : null,
    ].filter(Boolean)]);
  } else if (v.days.length >= 2) {
    s.push(['Bowel movements', ['None logged in this period.']]);
  }
  const medLines = v.prn.map((p) => `${medLabel(p.med)}: ${p.doses} dose${p.doses === 1 ? '' : 's'}, ${amountText(p.amount, p.med)} total, `
    + `about ${round1(p.perDay)} ${unitWord(2, p.med)} a day (most in a day: ${fmtCount(p.maxDay)})${p.night ? `, ${p.night} at night` : ''}`);
  if (v.scheduled) medLines.push(`Scheduled doses: ${v.taken} of ${v.scheduled} checked off (${Math.round((v.taken / v.scheduled) * 100)}%)${v.missed ? `, ${v.missed} not recorded` : ''}`);
  if (medLines.length) s.push(['Medicines', medLines]);
  const sx = v.symptoms.map((x) => `${x.label}: worst ${SCALE[x.worst].toLowerCase()}, latest ${SCALE[x.latest].toLowerCase()}${x.bad ? ` (moderate or worse in ${x.bad} check-in${x.bad === 1 ? '' : 's'})` : ''}`);
  if (v.sleepScores.length) sx.unshift(`Sleep: average ${(v.sleepScores.reduce((a, b) => a + b, 0) / v.sleepScores.length).toFixed(1)}/10 over ${v.sleepScores.length} night${v.sleepScores.length === 1 ? '' : 's'}, worst ${Math.min(...v.sleepScores)}/10`);
  for (const c of v.choiceCounts) {
    sx.push(`${c.label}: ${Object.entries(c.counts).map(([val, n]) => `${choiceLabel(c.key, val).toLowerCase()} ${n}×`).join(', ')}`);
  }
  if (sx.length) s.push([`Symptoms (${v.checkins.length} check-in${v.checkins.length === 1 ? '' : 's'})`, sx]);
  if (v.weight) {
    const w = v.weight;
    const pct = (a) => ((a.kg - w.last.kg) / a.kg) * 100;
    s.push(['Weight', [
      `Latest: ${fmtWeight(w.last.kg)} (${shortDate(w.last.date)})`,
      w.atStart ? `Since ${shortDate(w.atStart.date)}: ${weightChange(w.atStart.kg, w.last.kg)}` : null,
      w.months3 ? `Since ${shortDate(w.months3.date)}: ${weightChange(w.months3.kg, w.last.kg)}` : null,
    ].filter(Boolean), [w.atStart, w.months3].some((a) => a && pct(a) >= 5) ? 'alert' : '']);
  }
  if (v.vitals.length) s.push([`Blood pressure & heart rate (${v.vitals.length} reading${v.vitals.length === 1 ? '' : 's'})`, vitalsSummary(v.vitals)]);
  const daily = [];
  if (v.temps.length) daily.push(`Temperature: ${v.temps.length} readings, highest ${fmtTemp(Math.max(...v.temps.map((t) => t.temp_f)))}`);
  if (v.water) daily.push(`Water: about ${fmtMl(v.water.avg)} a day (on ${v.water.days} days logged)${S.state.waterGoal ? `, goal ${fmtMl(S.state.waterGoal)}` : ''}`);
  if (v.exercise.total) daily.push(`Exercise: ${fmtMin(v.exercise.total)} over ${v.exercise.active} of ${v.days.length} days`);
  if (daily.length) s.push(['Daily habits', daily]);
  if (v.notes.length) s.push(['Recent notes', v.notes.map((j) => `${shortDate(j.date)}${j.feeling ? ` (${FEELINGS[j.feeling - 1][2].toLowerCase()})` : ''}: ${j.text}`)]);
  return s;
}

function viewVisitSummary(R) {
  const now = localNow();
  const last = lastVisitDate(now);
  if (!R.since) R.since = last ? 'last' : '14';
  const start = R.since === 'last' && last ? last : addDays(now.date, -(Number(R.since === 'last' ? 14 : R.since) - 1));
  const v = buildVisit(start, now);
  const sections = visitSections(v);
  const questions = S.state.questions || [];
  const saveQs = (qs) => mutate('settings', { method: 'POST', body: { visit_questions: qs } });
  const qIn = h('input', { placeholder: 'Add a question for the doctor', maxlength: 300 });
  const period = `${shortDate(start)} – ${shortDate(now.date)}, ${now.date.slice(0, 4)}`;

  const summaryText = () => [`Visit summary`, period, `Printed ${shortDate(now.date)}`, ...sections.flatMap(([title, lines]) => ['', title, ...lines.map((l) => `  ${l}`)]),
    ...(questions.some((q) => !q.done) ? ['', 'Questions to ask', ...questions.filter((q) => !q.done).map((q) => `  • ${q.text}`)] : [])].join('\n');
  const share = async () => {
    const text = [`Since last visit: ${period}`, ...sections.flatMap(([title, lines]) => ['', title, ...lines.map((l) => `  ${l}`)]),
      ...(questions.some((q) => !q.done) ? ['', 'Questions to ask', ...questions.filter((q) => !q.done).map((q) => `  • ${q.text}`)] : [])].join('\n');
    try {
      if (navigator.share) await navigator.share({ title: 'Visit summary', text });
      else { await navigator.clipboard.writeText(text); toast('Summary copied.'); }
    } catch (e) { if (e?.name !== 'AbortError') toast('Couldn’t share on this device.', true); }
  };

  const sinceOpts = [...(last ? [['last', `Since last visit (${shortDate(last)})`]] : []), ['7', 'Last 7 days'], ['14', 'Last 14 days'], ['30', 'Last 30 days']];
  return [
    h('div', { class: 'card form no-print' },
      h('select', { 'aria-label': 'Period', onchange: (e) => { R.since = e.target.value; e.target.blur(); render(); } },
        sinceOpts.map(([val, label]) => h('option', { value: val, selected: R.since === val }, label)))),
    h('div', { class: 'print-only print-title' }, h('strong', {}, 'Since last visit'), h('span', {}, `${period} · Printed ${shortDate(now.date)}`)),
    h('p', { class: 'visit-period no-print' }, period),
    sections.map(([title, lines, cls]) => h('div', { class: `card visit-block ${cls || ''}` },
      h('h3', {}, title), h('ul', {}, lines.map((l) => h('li', {}, l))))),
    h('div', { class: 'card visit-block' },
      h('h3', {}, 'Questions to ask'),
      questions.length ? h('ul', { class: 'q-list' }, questions.map((q, i) => h('li', { class: q.done ? 'done' : '' },
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: q.done, class: 'no-print',
          onchange: () => saveQs(questions.map((x, j) => (j === i ? { ...x, done: !x.done } : x))) }), h('span', {}, q.text)),
        h('button', { type: 'button', class: 'icon-btn small no-print', 'aria-label': 'Remove question',
          onclick: () => saveQs(questions.filter((_, j) => j !== i)) }, '✕')))) : h('p', { class: 'muted' }, 'No questions yet.'),
      h('div', { class: 'add-time no-print' }, qIn, h('button', { type: 'button', class: 'btn ghost', onclick: () => {
        if (qIn.value.trim()) saveQs([...questions, { text: qIn.value.trim(), done: false }]);
      } }, 'Add'))),
    h('div', { class: 'btn-row no-print' },
      h('button', { class: 'btn primary', onclick: share }, 'Share'),
      h('button', { class: 'btn ghost', onclick: () => printOrPdf(`Visit summary ${now.date}`, summaryText()) }, 'Print or PDF')),
    h('p', { class: 'hint' }, 'Tip: add questions as they come up, then tick them off at the visit.'),
  ];
}

function viewReport() {
  const R = (S.report ||= { days: 7, med: 'all', open: new Set(), mode: params.get('mode') === 'visit' ? 'visit' : 'charts' });
  const modeSwitch = h('div', { class: 'segmented two no-print', role: 'group', 'aria-label': 'Report type' },
    [['charts', 'Charts & log'], ['visit', 'Visit summary']].map(([m, label]) => h('button', {
      type: 'button', 'aria-pressed': String((R.mode || 'charts') === m), onclick: () => { R.mode = m; render(); window.scrollTo(0, 0); },
    }, label)));
  if (R.mode === 'visit') return [header('Report', 'For the doctor'), modeSwitch, viewVisitSummary(R)];

  const r = buildReport();
  reportColors(r);
  const t = r.totals;

  const ranges = h('div', { class: 'segmented', role: 'group', 'aria-label': 'Date range' },
    [[1, 'Day'], [7, 'Week'], [14, '2 wks'], [30, 'Month'], [60, '2 mos']].map(([n, label]) => h('button', {
      type: 'button', 'aria-pressed': String(R.days === n), onclick: () => { R.days = n; render(); },
    }, label)));

  const dayNav = R.days === 1 ? h('div', { class: 'report-daynav' },
    h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Previous day', onclick: () => { R.end = addDays(r.end, -1); render(); } }, '‹'),
    h('strong', {}, fmtDate(r.end, { weekday: 'short', month: 'short', day: 'numeric' })),
    h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Next day', disabled: r.end >= r.now.date,
      onclick: () => { R.end = addDays(r.end, 1); render(); } }, '›')) : null;

  const picker = h('select', { 'aria-label': 'Medication', onchange: (e) => { R.med = e.target.value; e.target.blur(); render(); } },
    h('option', { value: 'all' }, 'All medications'),
    // Current medicines A to Z, then the ones on hold under their own heading.
    (() => {
      const opt = (m) => h('option', { value: String(m.id), selected: String(m.id) === R.med }, medLabel(m));
      const held = S.state.meds.filter((m) => !m.active && !isRemoved(m)).sort(byName);
      const gone = S.state.meds.filter(isRemoved).sort(byName);
      return [
        h('optgroup', { label: 'Current' }, S.state.meds.filter((m) => m.active).sort(byName).map(opt)),
        held.length ? h('optgroup', { label: 'On hold' }, held.map(opt)) : null,
        gone.length ? h('optgroup', { label: 'Deleted (history only)' }, gone.map(opt)) : null,
      ];
    })());

  const stat = (label, n, cls = '') => h('div', { class: `stat ${cls}` }, h('strong', {}, String(n)), h('span', {}, label));

  const dayCard = (d) => {
    const open = R.open.has(d.day) || !!r.med;
    const toggle = () => { R.open.has(d.day) ? R.open.delete(d.day) : R.open.add(d.day); render(); };
    return h('div', { class: `report-day${open ? ' open' : ''}` },
      h('button', { class: 'report-day-head', 'aria-expanded': String(open), onclick: toggle },
        h('span', { class: 'report-day-name' }, fmtDate(d.day, { weekday: 'short', month: 'short', day: 'numeric' })),
        h('span', { class: 'dots', 'aria-hidden': 'true' }, d.slots.map((s) => h('i', { class: `dot ${s.status}` }))),
        h('span', { class: 'report-day-count' }, d.slots.length ? `${d.taken} of ${d.slots.length}` : d.prn.length ? `${d.prn.length} as needed` : d.water ? fmtMl(d.water) : d.exercise.length ? fmtMin(d.exercise.reduce((a, x) => a + x.minutes, 0)) : '')),
      h('div', { class: 'day-details' },
        [...dayTimeline(d), ...d.checkins.map((c) => ({ t: c.time, kind: 'checkin', c }))].sort((a, b) => a.t.localeCompare(b.t)).map((e) => h('div', { class: 'detail' },
          h('span', { class: 'detail-time' }, fmtTime(e.t)),
          e.kind === 'checkin'
            ? h('span', { class: 'detail-main' }, h('strong', {}, `${partName(e.c.time)} check-in`),
              h('span', { class: e.c.flags.length ? 'fever-text' : '' }, checkinSummary(e.c)), e.c.note ? h('span', { class: 'muted' }, e.c.note) : null)
          : e.kind === 'pain'
            ? h('span', { class: 'detail-main' }, h('strong', {}, `Pain ${e.p.score}/10 · ${painWord(e.p.score)}`),
              e.p.note ? h('span', {}, e.p.note) : null)
            : e.kind === 'bowel'
              ? h('span', { class: 'detail-main' }, h('strong', { class: e.b.blood || e.b.black ? 'fever-text' : '' }, 'Bowel movement'),
                h('span', {}, `${bowelText(e.b).replace(/^Bowel movement,? ?/, '')}${e.b.note ? ` · ${e.b.note}` : ''}`))
            : e.kind === 'episode'
              ? h('span', { class: 'detail-main' }, h('strong', { class: e.ep.severity === 'major' ? 'fever-text' : '' }, episodeLabel(e.ep)),
                h('span', {}, `${e.ep.ended_at && !noLength(e.ep) ? `Lasted ${fmtLength(epMinutes(e.ep))}` : lengthText(e.ep)[0].toUpperCase() + lengthText(e.ep).slice(1)}${e.ep.note ? ` · ${e.ep.note}` : ''}`))
            : e.kind === 'weight'
              ? h('span', { class: 'detail-main' }, h('strong', {}, `Weight ${fmtWeight(e.w.kg)}`), e.w.note ? h('span', {}, e.w.note) : null)
            : e.kind === 'vitals'
              ? h('span', { class: 'detail-main' }, h('strong', { class: vitalWarnings(e.v).length ? 'fever-text' : '' }, vitalsText(e.v)),
                e.v.note ? h('span', {}, e.v.note) : null)
            : e.kind === 'temp'
              ? h('span', { class: 'detail-main' }, h('strong', { class: e.x.temp_f >= feverF() ? 'fever-text' : '' },
                `${fmtTemp(e.x.temp_f)}${e.x.chills ? ' · chills' : ''}${e.x.temp_f >= feverF() ? ' · fever' : ''}`), e.x.note ? h('span', {}, e.x.note) : null)
            : h('span', { class: 'detail-main' }, r.med ? null : h('strong', {}, medLabel(e.med)),
              h('span', { class: `status ${e.status}` }, e.text)))),
        d.exercise.length ? h('div', { class: 'detail' },
          h('span', { class: 'detail-time' }, 'Exercise'),
          h('span', { class: 'detail-main' }, h('strong', {}, exerciseSummary(d.exercise)))) : null,
        d.water ? h('div', { class: 'detail' },
          h('span', { class: 'detail-time' }, 'Water'),
          h('span', { class: 'detail-main' }, h('strong', {}, fmtMl(d.water)))) : null,
        d.notes.map((j) => h('div', { class: 'detail note-line' },
          h('span', { class: 'detail-time' }, 'Note'),
          h('span', { class: 'detail-main' },
            j.feeling ? h('strong', {}, `${FEELINGS[j.feeling - 1][1]} ${FEELINGS[j.feeling - 1][2]}`) : null,
            j.text ? h('span', {}, j.text) : null)))));
  };

  return [
    header('Report', r.from === r.end ? fmtDate(r.end) : `${shortDate(r.from)} – ${shortDate(r.end)}`),
    modeSwitch,
    h('div', { class: 'card form no-print' }, ranges, dayNav, picker),
    h('div', { class: 'print-only print-title' },
      h('strong', {}, 'Care Companion report'),
      h('span', {}, [
        r.from === r.end ? fmtDate(r.end, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })
          : `${shortDate(r.from)} – ${shortDate(r.end)}, ${r.end.slice(0, 4)}`,
        r.med ? medLabel(r.med) : 'All medications',
        `Printed ${fmtDate(r.now.date, { month: 'short', day: 'numeric', year: 'numeric' })}`,
      ].join(' · '))),
    r.med ? h('div', { class: 'card' },
      h('strong', {}, medLabel(r.med)),
      h('p', { class: 'row-sub' }, scheduleText(r.med)),
      r.med.instructions ? h('p', { class: 'row-sub' }, r.med.instructions) : null) : null,
    h('div', { class: 'card summary' },
      h('div', { class: 'big' }, r.pct == null ? '–' : `${r.pct}%`),
      h('p', { class: 'muted' }, 'of scheduled doses checked off as taken'),
      h('div', { class: 'stats' },
        stat('Taken', t.taken, 'ok'), stat('Skipped', t.skipped), stat('Not recorded', t.missed, 'warn'), stat('As needed or extra', t.prn))),
    r.med ? null : section(R.days === 1 ? 'Symptom summary' : `Symptom summary · ${({ 7: 'week', 14: '2 weeks', 30: 'month', 60: '2 months' })[R.days] || `${R.days} days`}`, symptomSummaryCard(r)),
    // On paper the charts sit two to a row; on screen they stack.
    h('div', { class: 'report-charts' },
      section(R.days === 1 ? 'Doses through the day' : 'Medicines taken per day', usageChart(r)),
      section(R.days === 1 ? 'Pain through the day' : 'Pain per day', painChart(r)),
      section(R.days === 1 ? 'Water through the day' : 'Water per day', waterChart(r)),
      section(R.days === 1 ? 'Exercise through the day' : 'Exercise per day', exerciseChart(r)),
      section(R.days === 1 ? 'Temperature through the day' : 'Temperature', tempChart(r)),
      section('Blood pressure & heart rate', vitalsTable(r)),
      R.days > 1 ? section('Weight', weightChart(r)) : null,
      section(R.days === 1 ? 'Sleep' : 'Sleep per night', sleepChart(r)),
      section('Symptoms', symptomChart(r))),
    r.days.length
      ? section('Day by day', h('div', { class: 'list' }, r.days.map(dayCard)))
      : empty('Nothing recorded in this period yet.'),
    h('div', { class: 'btn-row no-print' },
      h('button', { class: 'btn primary', onclick: () => shareReport(r) }, 'Share'),
      h('button', { class: 'btn ghost', onclick: () => printOrPdf(`Care report ${r.from} to ${r.end}`, reportText(r)) }, 'Print or PDF')),
    h('p', { class: 'hint' }, '“Not recorded” means nobody checked the dose off in Care; it may still have been taken. Based on each medication’s current schedule.'),
  ];
}

function dayLabel(day, today) {
  if (day === today) return 'Today';
  if (day === addDays(today, -1)) return 'Yesterday';
  return fmtDate(day, { weekday: 'short', month: 'short', day: 'numeric' });
}

// ---------- settings & reminders ----------

// ---------- PDF (for iPhone, where the browser's print command does nothing) ----------
// A plain, tidy text PDF made right here on the phone: nothing is sent anywhere. The share sheet
// then offers Print, Save to Files, Mail and Messages.

// Helvetica letter widths (per 1000), space to tilde; anything else counts as an average letter.
const HELV = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556,
  278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667,
  944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500,
  278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
const WIN = { '€': 128, '‚': 130, '„': 132, '…': 133, '‘': 145, '’': 146, '“': 147, '”': 148, '•': 149, '–': 150, '—': 151, '™': 153 };
// Make text safe for the built-in PDF font: keep accents and ° · ×, swap symbols it lacks, drop emoji.
const pdfClean = (s) => String(s)
  .replace(/✓/g, 'OK').replace(/⚠️?|⛔/g, '!').replace(/→/g, '->').replace(/≥/g, '>=').replace(/≤/g, '<=').replace(/₂/g, '2').replace(/⚡/g, '')
  .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu, '')
  .replace(/[^\x00-\xFF€‚„…‘’“”•–—™]/g, '?').replace(/ {2,}/g, ' ');
const pdfWidth = (s, size, bold) => [...s].reduce((w, c) => w + (HELV[c.charCodeAt(0) - 32] || 556), 0) * size / 1000 * (bold ? 1.08 : 1);
const pdfStr = (s) => [...s].map((c) => {
  const code = WIN[c] ?? c.charCodeAt(0);
  if (c === '(' || c === ')' || c === '\\') return `\\${c}`;
  return code > 126 || code < 32 ? `\\${code.toString(8).padStart(3, '0')}` : c;
}).join('');

// blocks: [{ text, size, bold, indent, gap }] -> a Blob holding a letter-size PDF.
function makePdf(blocks, footer) {
  const W = 612, H = 792, M = 54, pages = [];
  let ops = [], y = H - M;
  const newPage = () => { if (ops.length) pages.push(ops); ops = []; y = H - M; };
  for (const b of blocks) {
    const size = b.size || 10.5, lead = size * 1.38, x = M + (b.indent || 0), maxW = W - M - x;
    y -= b.gap || 0;
    const words = pdfClean(b.text).split(' ');
    const lines = [];
    let line = '';
    for (const word of words) {
      const next = line ? `${line} ${word}` : word;
      if (line && pdfWidth(next, size, b.bold) > maxW) { lines.push(line); line = word; } else line = next;
    }
    lines.push(line);
    // Keep a heading with the line after it.
    if (b.bold && y - lead * (lines.length + 1) < M + 20) newPage();
    for (const l of lines) {
      if (y - lead < M + 20) newPage();
      y -= lead;
      ops.push(`BT /${b.bold ? 'F2' : 'F1'} ${size} Tf ${x.toFixed(1)} ${y.toFixed(1)} Td (${pdfStr(l)}) Tj ET`);
    }
  }
  newPage();
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', null,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'];
  const kids = [];
  pages.forEach((p, i) => {
    const foot = `BT /F1 8.5 Tf ${M} 30 Td (${pdfStr(pdfClean(`${footer} · page ${i + 1} of ${pages.length}`))}) Tj ET`;
    const stream = [...p, foot].join('\n');
    objs.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${objs.length} 0 R >>`);
    kids.push(`${objs.length} 0 R`);
  });
  objs[1] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${kids.length} >>`;
  let out = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
  const offs = objs.map((o, i) => { const at = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return at; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new Blob([Uint8Array.from(out, (c) => c.charCodeAt(0) & 255)], { type: 'application/pdf' });
}

// The app's plain-text reports -> PDF blocks: first line is the title, the lines up to the first blank
// line are under it, unindented lines are headings, indented lines are entries.
function textBlocks(text) {
  const lines = text.split('\n');
  const blocks = [{ text: lines[0], size: 18, bold: true }];
  let i = 1;
  for (; i < lines.length && lines[i].trim(); i++) blocks.push({ text: lines[i], size: 10.5, gap: 2 });
  for (; i < lines.length; i++) {
    const l = lines[i];
    if (!l.trim()) continue;
    const indented = /^\s/.test(l);
    blocks.push(indented ? { text: l.trim(), indent: 14, gap: 1 } : l.length > 60 ? { text: l, size: 9.5, gap: 12 } : { text: l, size: 12.5, bold: true, gap: 12 });
  }
  return blocks;
}

// ---------- PDF of what's on screen (iPhone) ----------
// Copies the report as it looks (cards, colours, charts and every entry) into a PDF, right here on the
// phone: nothing is sent anywhere. Text and boxes stay sharp; each chart goes in as a picture.

// Any CSS colour -> [r, g, b] (0–1), blended onto white. A 1×1 canvas does the parsing.
const colorCache = new Map();
let colorCtx = null;
function pdfColor(css) {
  if (colorCache.has(css)) return colorCache.get(css);
  colorCtx ||= Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
  colorCtx.clearRect(0, 0, 1, 1);
  colorCtx.fillStyle = '#fff';
  colorCtx.fillStyle = css;
  colorCtx.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = colorCtx.getImageData(0, 0, 1, 1).data;
  const k = a / 255;
  const out = a === 0 ? null : [r, g, b].map((v) => (v * k + 255 * (1 - k)) / 255);
  colorCache.set(css, out);
  return out;
}
const rgb = (c) => c.map((v) => v.toFixed(3)).join(' ');
const num = (v) => (Math.round(v * 100) / 100).toString();
// A rectangle with rounded corners, as a PDF path.
function rrectPath(x, y, w, hgt, r) {
  r = Math.max(0, Math.min(r, w / 2, hgt / 2));
  if (!r) return `${num(x)} ${num(y)} ${num(w)} ${num(hgt)} re`;
  const k = r * 0.4477;
  return [`${num(x + r)} ${num(y)} m`, `${num(x + w - r)} ${num(y)} l`, `${num(x + w - k)} ${num(y)} ${num(x + w)} ${num(y + k)} ${num(x + w)} ${num(y + r)} c`,
    `${num(x + w)} ${num(y + hgt - r)} l`, `${num(x + w)} ${num(y + hgt - k)} ${num(x + w - k)} ${num(y + hgt)} ${num(x + w - r)} ${num(y + hgt)} c`,
    `${num(x + r)} ${num(y + hgt)} l`, `${num(x + k)} ${num(y + hgt)} ${num(x)} ${num(y + hgt - k)} ${num(x)} ${num(y + hgt - r)} c`,
    `${num(x)} ${num(y + r)} l`, `${num(x)} ${num(y + k)} ${num(x + k)} ${num(y)} ${num(x + r)} ${num(y)} c`, 'h'].join(' ');
}

// A chart (SVG) -> JPEG bytes, with its colours and fonts written into it so it looks the same on its own.
const SVG_PROPS = ['fill', 'stroke', 'stroke-width', 'stroke-dasharray', 'stroke-linecap', 'stroke-linejoin', 'opacity', 'fill-opacity',
  'stroke-opacity', 'font-size', 'font-weight', 'font-family', 'text-anchor', 'dominant-baseline', 'visibility', 'display'];
async function svgToJpeg(svgEl, w, hgt) {
  const clone = svgEl.cloneNode(true);
  const src = [svgEl, ...svgEl.querySelectorAll('*')], dst = [clone, ...clone.querySelectorAll('*')];
  src.forEach((el, i) => {
    const cs = getComputedStyle(el);
    const style = SVG_PROPS.map((p) => {
      let v = cs.getPropertyValue(p);
      if ((p === 'fill' || p === 'stroke') && v && v !== 'none' && !v.startsWith('url')) {
        const c = pdfColor(v);
        v = c ? `rgb(${c.map((x) => Math.round(x * 255)).join(',')})` : 'none';
      }
      return v ? `${p}:${v}` : '';
    }).filter(Boolean).join(';');
    dst[i].setAttribute('style', style);
    dst[i].removeAttribute('class');
  });
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('width', String(w));
  clone.setAttribute('height', String(hgt));
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(clone))}`;
  await img.decode();
  const scale = 2.5;
  const cv = Object.assign(document.createElement('canvas'), { width: Math.round(w * scale), height: Math.round(hgt * scale) });
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.drawImage(img, 0, 0, cv.width, cv.height);
  return { data: atob(cv.toDataURL('image/jpeg', 0.9).split(',')[1]), pw: cv.width, ph: cv.height };
}

// Walks the screen and turns it into drawing steps (in screen pixels from the top of `root`).
async function screenOps(root) {
  const base = root.getBoundingClientRect();
  const X = (v) => v - base.left, Y = (v) => v - base.top;
  const ops = [], breaks = [], images = [];
  const visible = (el) => {
    if (el.checkVisibility && !el.checkVisibility({ contentVisibilityAuto: true, opacityProperty: true, visibilityProperty: true })) return false;
    const cs = getComputedStyle(el); return cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity) > 0.05;
  };
  const walk = async (el) => {
    if (!(el instanceof Element) || !visible(el)) return;
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) { if (cs.display === 'contents') for (const c of el.childNodes) await walkNode(c); return; }
    const x = X(r.left), y = Y(r.top);
    if (el.tagName === 'svg' || el.tagName === 'SVG') {
      if (r.width >= 40) {
        try {
          const jpg = await svgToJpeg(el, r.width, r.height);
          images.push(jpg);
          ops.push({ y0: y, y1: y + r.height, ps: `q ${num(r.width)} 0 0 ${num(-r.height)} ${num(x)} ${num(y + r.height)} cm /Im${images.length} Do Q` });
        } catch { /* a chart that can't be copied is left out */ }
      }
      breaks.push(y + r.height);
      return;
    }
    if (/^(INPUT|SELECT|TEXTAREA|BUTTON|IMG)$/.test(el.tagName) && !el.closest('.report-day-head, .sx-line, summary')) return;
    const radius = parseFloat(cs.borderTopLeftRadius) || 0;
    const bg = pdfColor(cs.backgroundColor);
    if (bg && !(bg[0] > 0.995 && bg[1] > 0.995 && bg[2] > 0.995)) ops.push({ y0: y, y1: y + r.height, ps: `${rgb(bg)} rg ${rrectPath(x, y, r.width, r.height, radius)} f` });
    const sides = ['Top', 'Right', 'Bottom', 'Left'].map((s) => [parseFloat(cs[`border${s}Width`]) || 0, cs[`border${s}Style`], pdfColor(cs[`border${s}Color`])]);
    const dash = (st) => (st === 'dashed' ? '[3 3] 0 d ' : st === 'dotted' ? '[1 2] 0 d ' : '');
    if (sides.every(([w, st, c]) => w > 0 && st !== 'none' && c) && sides.every(([w]) => w === sides[0][0])) {
      const [w, st, c] = sides[0];
      ops.push({ y0: y, y1: y + r.height, ps: `q ${dash(st)}${rgb(c)} RG ${num(w)} w ${rrectPath(x + w / 2, y + w / 2, r.width - w, r.height - w, Math.max(0, radius - w / 2))} S Q` });
    } else {
      sides.forEach(([w, st, c], i) => {
        if (!(w > 0 && st !== 'none' && c)) return;
        const [lx, ly, lw, lh] = [[x, y, r.width, w], [x + r.width - w, y, w, r.height], [x, y + r.height - w, r.width, w], [x, y, w, r.height]][i];
        ops.push({ y0: ly, y1: ly + lh, ps: `${rgb(c)} rg ${num(lx)} ${num(ly)} ${num(lw)} ${num(lh)} re f` });
      });
    }
    // List bullets (drawn by the browser, not in the text).
    if (el.tagName === 'LI' && el.parentElement && getComputedStyle(el).listStyleType !== 'none' && el.parentElement.tagName === 'UL') {
      const c = pdfColor(cs.color) || [0, 0, 0];
      ops.push({ y0: y, y1: y + 2, text: true, ps: `${rgb(c)} rg BT /F1 ${num(parseFloat(cs.fontSize))} Tf 1 0 0 -1 ${num(x - 11)} ${num(y + parseFloat(cs.fontSize) * 1.05)} Tm (${pdfStr('•')}) Tj ET` });
    }
    // Good places for a page break: under a block, but not right under a heading.
    const inChart = el.parentElement?.closest('.chart') && el.tagName !== 'TR';
    if (!/^inline/.test(cs.display) && !inChart && !el.matches('h1, h2, h3, .section-title, .period-head, .chemo-sub, .label, summary, .med-group-title')) breaks.push(y + r.height);
    // A closed drop-down shows only its summary line.
    for (const c of el.childNodes) if (!(el.tagName === 'DETAILS' && !el.open && c.tagName !== 'SUMMARY')) await walkNode(c);
  };
  const walkNode = async (n) => {
    if (n.nodeType === Node.ELEMENT_NODE) return walk(n);
    if (n.nodeType !== Node.TEXT_NODE || !n.data.trim()) return;
    const cs = getComputedStyle(n.parentElement);
    const c = pdfColor(cs.color);
    if (!c) return;
    const size = parseFloat(cs.fontSize);
    const bold = (parseInt(cs.fontWeight, 10) || 400) >= 600;
    const upper = cs.textTransform === 'uppercase';
    const range = document.createRange();
    for (const m of n.data.matchAll(/\S+/g)) {
      range.setStart(n, m.index);
      range.setEnd(n, m.index + m[0].length);
      const rect = range.getClientRects()[0];
      if (!rect || !rect.width) continue;
      const word = pdfClean(upper ? m[0].toUpperCase() : m[0]).trim();
      if (!word) continue;
      // Shrink a word a little if the PDF font would make it wider than it is on screen.
      const w = pdfWidth(word, size, bold);
      const squeeze = w > rect.width * 0.98 ? (rect.width * 0.98) / w : 1;
      const base0 = Y(rect.top) + rect.height / 2 + size * 0.34;
      ops.push({ y0: Y(rect.top), y1: Y(rect.bottom), text: true,
        ps: `${rgb(c)} rg BT /${bold ? 'F2' : 'F1'} ${num(size)} Tf ${num(squeeze)} 0 0 -1 ${num(X(rect.left))} ${num(base0)} Tm (${pdfStr(word)}) Tj ET` });
    }
  };
  await walk(root);
  return { ops, breaks: [...new Set(breaks.map((b) => Math.round(b)))].sort((a, b) => a - b), images, width: base.width, height: base.height };
}

// Drawing steps -> pages -> a PDF Blob.
function opsToPdf({ ops, breaks, images, width, height }, footer) {
  const W = 612, H = 792, M = 36, MB = 44;
  const s = (W - 2 * M) / width;
  const pageH = (H - M - MB) / s;
  // Page breaks at the lowest good spot that still fits.
  const cuts = [0];
  while (height - cuts.at(-1) > pageH) {
    const top = cuts.at(-1);
    const fit = breaks.filter((b) => b > top + pageH * 0.45 && b <= top + pageH);
    cuts.push(fit.length ? fit.at(-1) : top + pageH);
  }
  const pages = cuts.map((top, i) => {
    const bottom = cuts[i + 1] ?? height;
    const body = ops.filter((o) => (o.text ? o.y0 >= top - 0.5 && o.y0 < bottom - 0.5 : o.y1 > top && o.y0 < bottom)).map((o) => o.ps).join('\n');
    const clipH = (bottom - top) * s;
    return [
      `q ${M} ${num(H - M - clipH)} ${W - 2 * M} ${num(clipH + 1)} re W n`,
      `${num(s)} 0 0 ${num(-s)} ${M} ${num(H - M + top * s)} cm`,
      body, 'Q',
      `0.45 0.45 0.45 rg BT /F1 8.5 Tf ${M} 24 Td (${pdfStr(pdfClean(`${footer} · page ${i + 1} of ${cuts.length}`))}) Tj ET`,
    ].join('\n');
  });
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', null,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'];
  const imgRefs = images.map((im) => {
    objs.push(`<< /Type /XObject /Subtype /Image /Width ${im.pw} /Height ${im.ph} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${im.data.length} >>\nstream\n${im.data}\nendstream`);
    return objs.length;
  });
  const xobj = imgRefs.length ? ` /XObject << ${imgRefs.map((n, i) => `/Im${i + 1} ${n} 0 R`).join(' ')} >>` : '';
  const kids = pages.map((stream) => {
    objs.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >>${xobj} >> /Contents ${objs.length} 0 R >>`);
    return `${objs.length} 0 R`;
  });
  objs[1] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${kids.length} >>`;
  let out = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
  const offs = objs.map((o, i) => { const at = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return at; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new Blob([Uint8Array.from(out, (c) => c.charCodeAt(0) & 255)], { type: 'application/pdf' });
}

// The screen as a PDF: in light colours, with the print-only title, buttons hidden and every day opened.
async function screenPdf(name) {
  const root = $('#app main');
  const doc = document.documentElement;
  const theme = doc.dataset.theme;
  doc.dataset.theme = 'light';
  document.body.classList.add('pdf-snap');
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  try {
    return opsToPdf(await screenOps(root), `Care Companion · ${name}`);
  } finally {
    document.body.classList.remove('pdf-snap');
    if (theme) doc.dataset.theme = theme; else delete doc.dataset.theme;
  }
}

// Print on computers and Android. On iPhone (where printing from a web page does nothing), make a PDF
// of the screen, charts and all, then offer the share sheet: Print, Save to Files, Mail, Messages.
async function printOrPdf(name, text) {
  if (!isIOS) { window.print(); return; }
  toast('Making the PDF…');
  let blob;
  try { blob = await screenPdf(name); } catch { blob = makePdf(textBlocks(text), `Care Companion · ${name}`); }
  const file = new File([blob], `${name}.pdf`, { type: 'application/pdf' });
  // Sharing needs a fresh tap, so the PDF waits behind one button.
  const share = async () => {
    try {
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: name });
      else window.open(URL.createObjectURL(file), '_blank');
      close();
    } catch (e) {
      if (e?.name !== 'AbortError') toast('Couldn’t open the share sheet. Try again, or use Share.', true);
    }
  };
  const close = openSheet('PDF ready', h('div', { class: 'form' },
    h('p', {}, h('strong', {}, `${name}.pdf`), ` · ${Math.max(1, Math.round(blob.size / 1024))} KB`),
    h('button', { type: 'button', class: 'btn primary block', onclick: share }, 'Print, save or send'),
    h('p', { class: 'hint' }, 'Opens the share sheet: choose Print, Save to Files, Mail or Messages.')));
}
if (/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) window.__screenPdf = screenPdf; // for testing on a computer

// The medicine list as text, read from the list on screen (so it matches exactly).
function medListText() {
  const root = document.querySelector('.mt-title')?.parentElement;
  if (!root) return 'Medicines';
  const title = root.querySelector('.mt-title');
  const out = [title.querySelector('strong').textContent, title.querySelector('span')?.textContent || ''];
  for (const sec of root.querySelectorAll('.section')) {
    out.push('', sec.querySelector('.section-title')?.textContent || '');
    for (const tr of sec.querySelectorAll('tbody tr')) {
      out.push(`  ${[...tr.children].map((td) => td.innerText.replace(/\s*\n\s*/g, ', ').trim()).filter(Boolean).join(' · ')}`);
    }
  }
  return out.join('\n');
}

const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isStandalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const pushSupported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

function deviceKind() {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua) || isIOS) return 'iPad';
  if (/Android/.test(ua)) return 'Android phone';
  if (/Mac/.test(ua)) return 'Mac';
  return 'computer';
}

function b64ToBytes(s) {
  const raw = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

async function saveSubscription(sub, prefs) {
  await api('subscribe', { method: 'POST', body: {
    subscription: sub.toJSON(), label: `${S.name || 'Someone'}'s ${deviceKind()}`, ...prefs,
  } });
  S.sub = sub;
  await refresh();
}

async function enablePush() {
  // On iPhone the permission prompt must come straight from the tap, before any other await.
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') {
    toast('Notifications are off. To allow them: iPhone Settings → Notifications → Care.', true);
    return;
  }
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(S.state.vapidPublicKey) });
    await saveSubscription(sub, { meds: true, appts: true, missed: false, pain: true });
    toast('Reminders are on for this device');
  } catch (e) {
    toast(`Couldn't turn on reminders: ${e.message}`, true);
  }
}

async function disablePush() {
  const endpoint = S.sub.endpoint;
  try { await S.sub.unsubscribe(); } catch { /* already gone */ }
  S.sub = null;
  await mutate('unsubscribe', { method: 'POST', body: { endpoint } }, 'Reminders turned off for this device');
}

function viewSettings() {
  const out = [header('Settings', null, h('a', { class: 'btn ghost small', href: '/help' }, 'Help'))];

  out.push(h('div', { class: 'card form' },
    field('Your name on this device', h('input', { value: S.name, autocomplete: 'given-name',
      oninput: (e) => { S.name = e.target.value.trim(); store.set('name', S.name); } }), 'Shown next to doses you check off.'),
    field('Who Care is for', h('input', { value: S.state.patientName || '', maxlength: 40, placeholder: 'First name',
      onchange: (e) => mutate('settings', { method: 'POST', body: { patient_name: e.target.value } }, 'Name saved') })),
    (() => {
      const shown = h('strong', { class: 'family-code' }, '••••-••••-••••');
      return field('Family code', h('div', { class: 'add-time' }, shown,
        h('button', { type: 'button', class: 'btn ghost', onclick: (e) => {
          const hide = shown.textContent === S.code;
          shown.textContent = hide ? '••••-••••-••••' : S.code;
          e.target.textContent = hide ? 'Show' : 'Hide';
        } }, 'Show')), 'To add another phone: open Care on it and type this code.');
    })()));

  // Day or night colours, just for this device. "Auto" follows the phone's own setting.
  const theme = store.get('theme') || 'auto';
  const themeBtns = [['auto', 'Auto'], ['light', '☀️ Day'], ['dark', '🌙 Night']].map(([v, label]) => h('button', {
    type: 'button', 'aria-pressed': String(v === theme), onclick: () => {
      store.set('theme', v === 'auto' ? null : v);
      v === 'auto' ? delete document.documentElement.dataset.theme : (document.documentElement.dataset.theme = v);
      themeBtns.forEach((b, i) => b.setAttribute('aria-pressed', String(['auto', 'light', 'dark'][i] === v)));
    } }, label));
  out.push(section('Screen', h('div', { class: 'card form' },
    h('div', { class: 'segmented three', role: 'group', 'aria-label': 'Day or night colours' }, themeBtns),
    h('p', { class: 'hint' }, 'Night is darker and easier on the eyes. Auto follows the phone’s own setting.'))));

  const soundBtns = [['on', '🔊 On'], ['off', '🔇 Off']].map(([v, label]) => h('button', {
    type: 'button', 'aria-pressed': String((soundsOn() ? 'on' : 'off') === v), onclick: () => {
      store.set('sounds', v === 'off' ? 'off' : null);
      soundBtns.forEach((b, i) => b.setAttribute('aria-pressed', String(['on', 'off'][i] === v)));
      if (v === 'on') sfx.water(0.6);
    } }, label));
  out.push(section('Sounds', h('div', { class: 'card form' },
    h('div', { class: 'segmented two', role: 'group', 'aria-label': 'Sounds' }, soundBtns),
    h('p', { class: 'hint' }, 'A bubble when you add water (higher as you get closer to the goal), a chime for exercise, a little tune when a daily goal is reached, a silly toot for bowel movements (the bigger, the sillier), and a soft click for other logs. Medicines never make a sound. Just for this device; the phone’s silent switch turns them off too.'),
    h('div', { class: 'btn-row' },
      h('button', { type: 'button', class: 'btn ghost small', onclick: () => sfx.water(0.3) }, 'Try water'),
      h('button', { type: 'button', class: 'btn ghost small', onclick: () => sfx.goal() }, 'Try goal'),
      h('button', { type: 'button', class: 'btn ghost small', onclick: () => sfx.bowel('large') }, 'Try 💩'),
      h('button', { type: 'button', class: 'btn ghost small', onclick: () => sfx.tick() }, 'Try click')))));

  let reminders;
  if (isIOS && !isStandalone) {
    reminders = [
      h('p', {}, 'On iPhone, reminders work only once Care is on the Home Screen:'),
      h('ol', { class: 'steps' },
        h('li', {}, 'Tap the Share button (the square with an arrow) at the bottom of Safari.'),
        h('li', {}, 'Choose “Add to Home Screen”, then tap Add.'),
        h('li', {}, 'Open Care from the Home Screen, enter the family code again, and come back here.')),
    ];
  } else if (!pushSupported || !S.state.vapidPublicKey) {
    reminders = [h('p', {}, 'This browser can’t receive reminders. On iPhone, use Safari and add Care to the Home Screen.')];
  } else if (!S.sub) {
    reminders = [
      h('p', {}, 'Get a notification on this device when a dose or appointment is coming up.'),
      h('button', { class: 'btn primary block', onclick: enablePush }, 'Turn on reminders'),
    ];
  } else {
    const mine = S.state.devices.find((d) => d.endpoint === S.sub.endpoint) || { meds: 1, appts: 1, missed: 0 };
    const toggle = (key, label, hint) => h('label', { class: 'check' },
      h('input', { type: 'checkbox', checked: !!mine[key], onchange: async (e) => {
        try {
          await saveSubscription(S.sub, { meds: !!mine.meds, appts: !!mine.appts, missed: !!mine.missed, pain: !!mine.pain, sos: !!mine.sos, [key]: e.target.checked });
        } catch (err) { toast(err.message, true); }
      } }), h('span', {}, label, hint ? h('span', { class: 'hint block' }, hint) : null));
    reminders = [
      h('p', { class: 'ok-text' }, '✓ Reminders are on for this device'),
      toggle('meds', 'Medication times and refills'),
      toggle('appts', 'Appointments'),
      toggle('missed', 'Caregiver alerts', 'If a dose isn’t checked off within 30 minutes, and right away when a fever or warning sign is logged.'),
      toggle('sos', 'SOS alerts', 'When the SOS button is pressed. Repeats every minute until you tap “I’m on it”.'),
      toggle('pain', 'Pain check-ins', 'A reminder to rate pain at the times set below. Skipped if pain was rated in the last hour.'),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn ghost', onclick: async () => {
          try {
            const r = await api('test-push', { method: 'POST', body: { endpoint: S.sub.endpoint } });
            toast(r.ok ? 'Test sent. It should arrive in a few seconds.' : `The push service said ${r.status}. Try turning reminders off and on.`, !r.ok);
          } catch (e) { toast(e.message, true); }
        } }, 'Send a test'),
        h('button', { class: 'btn ghost', onclick: disablePush }, 'Turn off')),
    ];
  }
  out.push(section('Reminders on this device', h('div', { class: 'card form' }, reminders)));
  out.push(sosSettings());

  if (S.state.devices.length) {
    out.push(section('Devices getting reminders', h('div', { class: 'card' }, S.state.devices.map((d) =>
      h('div', { class: 'device' },
        h('strong', {}, d.label || 'Device', S.sub?.endpoint === d.endpoint ? h('span', { class: 'muted' }, ' (this one)') : null),
        h('span', { class: 'muted small' }, [d.meds && 'meds', d.appts && 'appointments', d.missed && 'missed doses', d.pain && 'pain check-ins', d.sos && 'SOS'].filter(Boolean).join(', ') || 'nothing'))))));
  }

  if (S.state.calendarToken) {
    const feed = `${location.host}/cal/${S.state.calendarToken}.ics`;
    const copy = async () => {
      try {
        await navigator.clipboard.writeText(`https://${feed}`);
        toast('Calendar link copied');
      } catch {
        toast('Couldn’t copy the link on this device.', true);
      }
    };
    out.push(section('Appointments in your Calendar', h('div', { class: 'card form' },
      h('p', {}, 'Show Care appointments in this phone’s Calendar app. They update on their own when either of you adds or changes one.'),
      h('a', { class: 'btn primary block', href: `webcal://${feed}` }, 'Subscribe in Calendar'),
      h('button', { class: 'btn ghost block', onclick: copy }, 'Copy calendar link'),
      h('p', { class: 'hint' }, 'The calendar link shows appointments only and can’t change anything. Share it only with people who should see them.'))));
  }

  const dtz = deviceTz();
  const tFever = h('input', { type: 'number', inputmode: 'decimal', step: 0.1, value: toUnit(feverF()).toFixed(1) });
  const tUnit = h('select', { 'aria-label': 'Temperature unit' },
    h('option', { value: 'C', selected: useC() }, '°C'), h('option', { value: 'F', selected: !useC() }, '°F'));
  // The fever level is typed in the unit currently shown and saved in °F.
  const feverToF = () => (useC() ? Math.round((Number(tFever.value) * 9 / 5 + 32) * 10) / 10 : Number(tFever.value));
  const urgentPeople = (S.state.contacts || []).filter((c) => c.urgent);
  out.push(section('Care team', h('div', { class: 'card form' },
    h('p', {}, urgentPeople.length ? `Called for fevers and warning signs: ${urgentPeople.map((c) => c.name).join(', ')}.`
      : 'No one is marked to call for fevers and warning signs yet.'),
    h('button', { type: 'button', class: 'btn ghost block', onclick: openCircle }, 'Circle of care (doctors, nurses, phone numbers)'),
    h('div', { class: 'grid2' },
      field(`Fever level (${tempUnit()})`, tFever),
      field('Temperatures in', tUnit)),
    h('p', { class: 'hint' }, 'Most cancer teams say to call at 38.0°C (100.4°F). Use the number your team gave you.'),
    h('button', { type: 'button', class: 'btn primary block', onclick: () => mutate('settings', { method: 'POST', body: {
      fever_f: feverToF(), temp_unit: tUnit.value,
    } }, 'Saved') }, 'Save fever level'),
    h('button', { type: 'button', class: 'btn ghost block', onclick: openWhenToCall }, 'When to call the care team'))));

  const cs = containers();
  const saveContainers = (list) => mutate('settings', { method: 'POST', body: { water_containers: list } }, 'Containers saved');
  const cName = h('input', { placeholder: 'Name, e.g. Yeti', 'aria-label': 'Container name', maxlength: 30 });
  const cMl = h('input', { type: 'number', inputmode: 'numeric', min: 1, max: 5000, placeholder: 'mL', 'aria-label': 'Container size in mL' });
  const goalIn = h('input', { type: 'number', inputmode: 'numeric', min: 0, max: 10000, step: 50, value: String(S.state.waterGoal ?? 2000), 'aria-label': 'Daily goal in mL' });
  out.push(section('Water', h('div', { class: 'card form' },
    h('span', { class: 'label' }, 'Containers (one tap adds a full one)'),
    cs.length ? h('div', { class: 'chips' }, cs.map((c, i) => h('span', { class: 'time-chip' }, `${c.name} · ${fmtMl(c.ml)}`,
      h('button', { type: 'button', class: 'icon-btn small', 'aria-label': `Remove ${c.name}`,
        onclick: () => { if (confirm(`Remove ${c.name}?`)) saveContainers(cs.filter((_, j) => j !== i)); } }, '✕')))) : null,
    h('div', { class: 'container-add' }, cName, cMl,
      h('button', { type: 'button', class: 'btn ghost', onclick: () => {
        const ml = Math.round(Number(cMl.value));
        if (!cName.value.trim() || !(ml > 0 && ml <= 5000)) return toast('Enter a name and a size in mL (up to 5,000).', true);
        saveContainers([...cs, { name: cName.value.trim(), ml }]);
      } }, 'Add')),
    h('p', { class: 'hint' }, 'Tip: the size is usually printed on the bottom of a bottle or cup, e.g. a 26 oz Yeti is about 770 mL.'),
    field('Daily goal (mL)', h('div', { class: 'add-time' }, goalIn,
      h('button', { type: 'button', class: 'btn ghost', onclick: () => mutate('settings', { method: 'POST', body: { water_goal: Number(goalIn.value) } }, 'Goal saved') }, 'Save')),
    'Ask the care team how much to aim for; set 0 to hide the goal.'))));

  const exGoalIn = h('input', { type: 'number', inputmode: 'numeric', min: 0, max: 600, step: 5, value: String(S.state.exerciseGoal ?? 20), 'aria-label': 'Daily exercise goal in minutes' });
  out.push(section('Exercise', h('div', { class: 'card form' },
    field('Daily goal (minutes)', h('div', { class: 'add-time' }, exGoalIn,
      h('button', { type: 'button', class: 'btn ghost', onclick: () => mutate('settings', { method: 'POST', body: { exercise_goal: Number(exGoalIn.value) } }, 'Goal saved') }, 'Save')),
    'Ask the care team what’s right during treatment; even short walks count. Set 0 to hide the goal.'))));

  const painTimes = S.state.painTimes || [];
  const savePainTimes = (times) => mutate('settings', { method: 'POST', body: { pain_times: times } }, 'Check-in times saved');
  const newPainTime = h('input', { type: 'time', 'aria-label': 'New check-in time', value: '12:00' });
  out.push(section('Pain check-in times', h('div', { class: 'card form' },
    h('p', {}, painTimes.length ? 'A reminder to rate pain goes out at:' : 'No pain check-ins are set.'),
    painTimes.length ? h('div', { class: 'chips' }, painTimes.map((t) => h('span', { class: 'time-chip' }, fmtTime(t),
      h('button', { type: 'button', class: 'icon-btn small', 'aria-label': `Remove ${fmtTime(t)}`,
        onclick: () => savePainTimes(painTimes.filter((x) => x !== t)) }, '✕')))) : null,
    h('div', { class: 'add-time' }, newPainTime,
      h('button', { type: 'button', class: 'btn ghost', onclick: () => {
        if (newPainTime.value && !painTimes.includes(newPainTime.value)) savePainTimes([...painTimes, newPainTime.value]);
      } }, 'Add time')),
    h('p', { class: 'hint' }, 'Each phone chooses whether to get these under “Reminders on this device”. Pain can also be rated any time, day or night, from the Today screen.'))));

  out.push(section('Time zone', h('div', { class: 'card form' },
    h('p', {}, 'Reminder times follow ', h('strong', {}, S.state.timezone || dtz), '.'),
    S.state.timezone && S.state.timezone !== dtz
      ? h('button', { class: 'btn ghost block', onclick: () => mutate('settings', { method: 'POST', body: { timezone: dtz } }, 'Time zone updated') }, `Switch to ${dtz}`)
      : null)));

  out.push(section(null,
    h('a', { class: 'btn ghost block', href: '/help' }, 'How to use Care (help)'),
    h('button', { class: 'btn ghost block', onclick: () => { if (confirm('Sign out on this device?')) signOut(); } }, 'Sign out on this device'),
    h('p', { class: 'hint center' }, 'Care Companion is a reminder helper. Always follow the care team’s instructions for doses and timing.')));
  return out;
}

// ---------- start ----------

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').then(async (reg) => {
    if ('PushManager' in window) {
      S.sub = await reg.pushManager.getSubscription();
      render();
    }
  }).catch(() => {});
  navigator.serviceWorker.addEventListener('message', (e) => {
    if (e.data?.type === 'open') {
      const url = new URL(e.data.url);
      setTab(url.searchParams.get('tab') || 'today');
      S.openPain = url.searchParams.get('pain') === '1';
      S.openRefill = Number(url.searchParams.get('refill')) || null;
      S.openSos = Number(url.searchParams.get('sos')) || null;
      refresh();
    }
  });
}

document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { refresh(); flushOutbox(); } });
setTimeout(flushOutbox, 3000);

// Pull down from the top of the screen to get the latest from the other phones.
(() => {
  const icon = h('span', { class: 'pull-icon' }, '↓');
  const label = h('span', {}, 'Pull to refresh');
  const pull = h('div', { class: 'pull', 'aria-hidden': 'true' }, icon, label);
  document.body.append(pull);
  const READY = 70;
  let startY = null, dist = 0, busy = false;
  const show = (d) => {
    pull.style.transform = `translate(-50%, ${Math.min(d, READY + 20) - 60}px)`;
    pull.style.opacity = String(Math.min(1, d / READY));
    pull.classList.toggle('ready', d >= READY);
    if (!busy) { label.textContent = d >= READY ? 'Let go to refresh' : 'Pull to refresh'; icon.textContent = d >= READY ? '↑' : '↓'; }
  };
  const end = () => { startY = null; pull.classList.remove('dragging'); };
  addEventListener('touchstart', (e) => {
    if (busy || window.scrollY > 0 || e.touches.length > 1 || document.body.classList.contains('sheet-open')) return;
    startY = e.touches[0].clientY;
    dist = 0;
    pull.classList.add('dragging');
  }, { passive: true });
  addEventListener('touchmove', (e) => {
    if (startY == null) return;
    dist = Math.max(0, (e.touches[0].clientY - startY) * 0.5);
    show(dist);
  }, { passive: true });
  addEventListener('touchcancel', () => { if (startY != null) { end(); show(0); } });
  addEventListener('touchend', async () => {
    if (startY == null) return;
    end();
    if (dist < READY) return show(0);
    busy = true;
    pull.classList.add('busy');
    icon.textContent = '↻';
    label.textContent = 'Refreshing…';
    show(READY);
    const ok = await refresh({ quiet: false });
    busy = false;
    pull.classList.remove('busy');
    icon.textContent = '↓';
    show(0);
    if (ok) toast('Up to date');
  });
})();
setInterval(() => { if (document.visibilityState === 'visible') refresh(); }, 60e3);

render();
refresh({ quiet: !!S.state });
if (!S.code) checkSetup();

// Ticks any running symptom timers on screen once a second, without redrawing the page.
setInterval(() => {
  for (const el of document.querySelectorAll('[data-since]')) el.textContent = fmtElapsed(Date.now() - Number(el.dataset.since));
}, 1000);
