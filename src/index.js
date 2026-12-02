import { sendPush, b64u } from './webpush.js';
import { localParts, addDays, wallMs, fmtTime, fmtDate, medOnDate, doseTimes } from './time.js';
import { calendarToken, buildCalendar } from './calendar.js';

const MIN = 60e3;
const enc = new TextEncoder();

class BadRequest extends Error {}

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const cal = url.pathname.match(/^\/cal\/([\w-]+)\.ics$/);
    if (cal) return calendarFeed(cal[1], env, url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    try {
      env = await withSetup(env);
      if (url.pathname === '/api/setup') return await setup(request, env);
      if (!(await authorized(request, env))) return json({ error: 'unauthorized' }, 401);
      return await route(request, env, url, ctx);
    } catch (e) {
      if (e instanceof BadRequest) return json({ error: e.message }, 400);
      console.error(e);
      return json({ error: 'Something went wrong on the server.' }, 500);
    }
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(withSetup(env).then((e) => (e.CODE_HASH ? runReminders(e, new Date(event.scheduledTime)) : null)));
  },
};

// ---------- auth ----------

const normCode = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const sha256 = async (s) => b64u.encode(await crypto.subtle.digest('SHA-256', enc.encode(s)));

// The family code (stored only as a hash) and the push keys live in the settings table.
// They're made by the first-run setup screen, so nothing has to be configured by hand.
async function withSetup(env) {
  const rows = (await env.DB.prepare("SELECT key, value FROM settings WHERE key IN ('code_hash', 'vapid')").all()
    .catch(() => { throw new BadRequest('The database isn’t set up yet. Run the deploy again (it creates the tables).'); })).results;
  const get = (k) => rows.find((r) => r.key === k)?.value;
  const vapid = get('vapid') ? JSON.parse(get('vapid')) : {};
  return { ...env, CODE_HASH: get('code_hash') || null, VAPID_PUBLIC_KEY: vapid.publicKey, VAPID_PRIVATE_JWK: vapid.privateJwk && JSON.stringify(vapid.privateJwk) };
}

async function authorized(request, env) {
  if (!env.CODE_HASH) return false;
  const given = enc.encode(await sha256(normCode((request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, ''))));
  const expected = enc.encode(env.CODE_HASH);
  return given.length === expected.length && crypto.subtle.timingSafeEqual(given, expected);
}

// GET: has this copy been set up yet? POST: set it up (only works once, before there's a family code).
async function setup(request, env) {
  if (request.method === 'GET') return json({ needsSetup: !env.CODE_HASH });
  if (request.method !== 'POST') return json({ error: 'Not found' }, 404);
  if (env.CODE_HASH) return json({ error: 'Care is already set up. Sign in with the family code.' }, 409);
  const b = await request.json().catch(() => ({}));
  const code = normCode(b.code);
  if (code.length < 8) throw new BadRequest('The family code needs at least 8 letters or numbers.');
  if (b.timezone && !validTz(b.timezone)) throw new BadRequest('Unknown time zone.');
  const db = env.DB;
  // ON CONFLICT DO NOTHING: if two people finish setup at the same moment, only the first wins.
  const res = await db.prepare("INSERT INTO settings(key, value) VALUES('code_hash', ?) ON CONFLICT(key) DO NOTHING").bind(await sha256(code)).run();
  if (!res.meta.changes) return json({ error: 'Care is already set up. Sign in with the family code.' }, 409);
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const { kty, crv, x, y, d } = await crypto.subtle.exportKey('jwk', pair.privateKey);
  const vapid = { publicKey: b64u.encode(await crypto.subtle.exportKey('raw', pair.publicKey)), privateJwk: { kty, crv, x, y, d } };
  const put = (key, value) => db.prepare(`INSERT INTO settings(key, value) VALUES(?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value`).bind(key, value);
  await db.batch([
    // Keep existing push keys if the code is being reset, so phones keep getting reminders.
    db.prepare("INSERT INTO settings(key, value) VALUES('vapid', ?) ON CONFLICT(key) DO NOTHING").bind(JSON.stringify(vapid)),
    put('patient_name', text(b.patient_name, 40) || 'the patient'),
    ...(b.timezone ? [put('timezone', b.timezone)] : []),
    put('temp_unit', b.temp_unit === 'F' ? 'F' : 'C'),
  ]);
  return json({ ok: true });
}

async function calendarFeed(token, env, url) {
  const given = enc.encode(token);
  env = await withSetup(env);
  const expected = enc.encode(await calendarToken(env.CODE_HASH || ''));
  if (!env.CODE_HASH || given.length !== expected.length || !crypto.subtle.timingSafeEqual(given, expected)) {
    return new Response('Not found', { status: 404 });
  }
  const tz = (await getTz(env)) || 'UTC';
  const since = addDays(localParts(new Date(), tz).date, -90);
  const appts = (await env.DB.prepare('SELECT * FROM appts WHERE at >= ? ORDER BY at').bind(since).all()).results;
  return new Response(buildCalendar(appts, tz, url.hostname), {
    headers: {
      'content-type': 'text/calendar; charset=utf-8',
      'content-disposition': 'inline; filename="care-appointments.ics"',
      'cache-control': 'no-store',
    },
  });
}

// ---------- validation ----------

const text = (v, max = 500) => String(v ?? '').trim().slice(0, max);
const required = (v, what) => { if (!v) throw new BadRequest(`${what} is required.`); return v; };
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '');
const isTime = (v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v || '');
const num = (v) => (v === '' || v == null || Number.isNaN(Number(v)) ? null : Number(v));
const validTz = (tz) => { try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; } };

// ---------- drug name check ----------

// Words that aren't part of a drug's name: strengths, forms, routes and our own labels.
const NOT_NAME = /\b(\d+(\.\d+)?\s*(mg|mcg|g|ml|iu|units?|%)?|mg|mcg|ml|iu|hcl|ec|cr|sr|xl|er|ds|odt|sub\s?q|subq|sc|iv|po|oral|tabs?|tablets?|caps?|capsules?|pills?|injection|inj|cream|gel|ointment|solution|powder|liquid|syrup|drops|patch|spray|fastab|premed|at clinic|breakthrough|breakout|add on|the|for)\b/gi;
const nameCore = (s) => s.toLowerCase().replace(NOT_NAME, ' ').replace(/[^a-z\s-]/g, ' ').replace(/\s+/g, ' ').trim();

async function getJson(u) {
  try {
    const r = await fetch(u, { signal: AbortSignal.timeout(6000), headers: { accept: 'application/json' } });
    return r.ok ? await r.json() : null;
  } catch { return null; }
}

// { known: true } if NIH RxNorm or Health Canada knows the name; otherwise { known: false, suggestions }.
// known is null when neither database could be reached, so the app doesn't nag.
async function drugCheck(name) {
  const parts = [...new Set([name.replace(/\(.*?\)/g, ' '), ...[...name.matchAll(/\((.*?)\)/g)].map((m) => m[1]), ...name.split('/')]
    .map(nameCore).filter((p) => p.length >= 3))];
  if (!parts.length) return { known: null };
  const suggestions = new Set();
  let reached = false;
  for (const p of parts) {
    const spell = await getJson(`https://rxnav.nlm.nih.gov/REST/spellingsuggestions.json?name=${encodeURIComponent(p)}`);
    const list = spell?.suggestionGroup?.suggestionList?.suggestion || [];
    if (spell) reached = true;
    if (list.some((x) => x.toLowerCase() === p)) return { known: true };
    const brands = await getJson(`https://health-products.canada.ca/api/drug/drugproduct/?brandname=${encodeURIComponent(p)}&lang=en&type=json`);
    if (Array.isArray(brands)) {
      reached = true;
      const whole = (b) => { const n = b.brand_name.toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim(); return n === p || n.startsWith(`${p} `); };
      if (brands.some(whole)) return { known: true };
    }
    list.forEach((x) => suggestions.add(x));
    if (p.includes(' ')) {
      const joined = await getJson(`https://rxnav.nlm.nih.gov/REST/spellingsuggestions.json?name=${encodeURIComponent(p.replace(/\s+/g, ''))}`);
      (joined?.suggestionGroup?.suggestionList?.suggestion || []).forEach((x) => suggestions.add(x));
    }
  }
  return reached ? { known: false, suggestions: [...suggestions].slice(0, 3) } : { known: null };
}

// ---------- API ----------

async function route(request, env, url, ctx) {
  const db = env.DB;
  const [, , resource, id] = url.pathname.split('/');
  const body = request.method === 'POST' ? await request.json().catch(() => ({})) : {};

  switch (`${request.method} ${resource}`) {
    case 'GET state':
      return json(await loadState(env));

    // Move a cycle to a new day 1 ("today is day 5", or start again after a delay). Only the cycle fields change; logged doses are untouched.
    case 'POST medcycle': {
      const med = await db.prepare('SELECT id, cycle_on, cycle_off FROM meds WHERE id = ?').bind(Number(body.id)).first();
      if (!med) throw new BadRequest('That medication is gone. Refresh and try again.');
      if (!(med.cycle_on > 0 && med.cycle_off > 0)) throw new BadRequest('This medication has no repeating cycle. Set one with Edit.');
      if (!isDate(body.cycle_start)) throw new BadRequest('Pick day 1 of the cycle.');
      const withBreak = 'break_from' in body;
      const bFrom = isDate(body.break_from) ? body.break_from : null, bTo = isDate(body.break_to) ? body.break_to : null;
      if (withBreak && ((bFrom == null) !== (bTo == null) || (bFrom && bTo < bFrom))) throw new BadRequest('Check the break dates.');
      const sets = ['cycle_start = ?'], vals = [body.cycle_start];
      if ('cycle_on' in body) {
        const on = Math.round(Number(body.cycle_on)), off = Math.round(Number(body.cycle_off));
        if (!(on >= 1 && on <= 180 && off >= 1 && off <= 180)) throw new BadRequest('Check the days on and off.');
        sets.push('cycle_on = ?', 'cycle_off = ?'); vals.push(on, off);
      }
      if (withBreak) { sets.push('break_from = ?', 'break_to = ?'); vals.push(bFrom, bTo); }
      if ('end_date' in body) { sets.push('end_date = ?'); vals.push(isDate(body.end_date) ? body.end_date : null); }
      else if (body.clear_end) sets.push('end_date = NULL');
      if (isDate(body.start_date)) { sets.push('start_date = ?'); vals.push(body.start_date); }
      await db.prepare(`UPDATE meds SET ${sets.join(', ')} WHERE id = ?`).bind(...vals, med.id).run();
      return json({ ok: true });
    }

    // Spelling check for a new medicine name. Only the name is sent, nothing about the person.
    case 'GET drugcheck':
      return json(await drugCheck(text(url.searchParams.get('name'), 100)));

    case 'POST settings': {
      const put = (key, value) => db.prepare(`INSERT INTO settings(key, value) VALUES(?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value`).bind(key, value).run();
      if (body.timezone !== undefined) {
        if (!validTz(body.timezone)) throw new BadRequest('Unknown time zone.');
        await put('timezone', body.timezone);
      }
      if (body.pain_times !== undefined) {
        const times = [...new Set((body.pain_times || []).filter(isTime))].sort().slice(0, 8);
        await put('pain_times', JSON.stringify(times));
      }
      if (body.water_containers !== undefined) {
        const containers = (body.water_containers || [])
          .map((c) => ({ name: text(c?.name, 30), ml: Math.round(Number(c?.ml)) }))
          .filter((c) => c.name && c.ml > 0 && c.ml <= 5000)
          .slice(0, 8);
        await put('water_containers', JSON.stringify(containers));
      }
      if (body.water_goal !== undefined) {
        const goal = Math.round(Number(body.water_goal));
        if (!(goal >= 0 && goal <= 10000)) throw new BadRequest('Pick a daily goal between 0 and 10,000 mL.');
        await put('water_goal', String(goal));
      }
      if (body.exercise_goal !== undefined) {
        const goal = Math.round(Number(body.exercise_goal));
        if (!(goal >= 0 && goal <= 600)) throw new BadRequest('Pick a daily goal between 0 and 600 minutes.');
        await put('exercise_goal', String(goal));
      }
      if (body.care_team !== undefined) {
        const t = body.care_team || {};
        await put('care_team', JSON.stringify({ name: text(t.name, 80), day: text(t.day, 40), after: text(t.after, 40) }));
      }
      if (body.patient_name !== undefined) await put('patient_name', text(body.patient_name, 40));
      if (body.temp_unit !== undefined) {
        if (!['C', 'F'].includes(body.temp_unit)) throw new BadRequest('Pick °C or °F.');
        await put('temp_unit', body.temp_unit);
      }
      if (body.fever_f !== undefined) {
        const f = Number(body.fever_f);
        if (!(f >= 99 && f <= 103)) throw new BadRequest('Pick a fever level between 99 and 103 °F.');
        await put('fever_f', String(f));
      }
      if (body.sos !== undefined) {
        const s = body.sos || {};
        const phone = text(s.phone, 30), back = text(s.back, 30);
        if ((phone && !/\d{3}/.test(phone)) || (back && !/\d{3}/.test(back))) throw new BadRequest('Check the phone number.');
        await put('sos', JSON.stringify({ name: text(s.name, 40), phone, back, location: !!s.location }));
      }
      if (body.visit_questions !== undefined) {
        const qs = (body.visit_questions || []).map((q) => ({ text: text(q?.text, 300), done: !!q?.done })).filter((q) => q.text).slice(0, 50);
        await put('visit_questions', JSON.stringify(qs));
      }
      return json({ ok: true });
    }

    case 'POST temp': {
      let f = Number(body.temp);
      if (f >= 34 && f <= 43) f = f * 9 / 5 + 32; // entered in °C
      if (!(f >= 93 && f <= 108)) throw new BadRequest('Enter a temperature in °C or °F.');
      f = Math.round(f * 10) / 10;
      const now = localParts(new Date(), (await getTz(env)) || 'UTC');
      const chills = body.chills ? 1 : 0;
      await db.prepare('INSERT INTO temps(date, time, temp_f, chills, note, created_at, created_by) VALUES(?, ?, ?, ?, ?, ?, ?)')
        .bind(isDate(body.date) ? body.date : now.date, isTime(body.time) ? body.time : now.time, f, chills,
          text(body.note, 500), new Date().toISOString(), text(body.by, 40)).run();
      const feverF = Number((await db.prepare("SELECT value FROM settings WHERE key = 'fever_f'").first())?.value || 100.4);
      const inC = ((await db.prepare("SELECT value FROM settings WHERE key = 'temp_unit'").first())?.value || 'C') === 'C';
      const shown = inC ? `${(Math.round(((f - 32) * 5 / 9) * 10) / 10).toFixed(1)}°C` : `${f}°F`;
      const fever = f >= feverF;
      if (fever || chills) {
        ctx.waitUntil(alertCaregivers(env, {
          title: fever ? `🌡️ Fever: ${shown}` : '🌡️ Shaking chills reported',
          body: `${text(body.by, 40) || 'Someone'} logged ${shown}${chills ? ' with shaking chills' : ''}. Call the care team now.`,
          tag: 'fever', url: '/',
        }));
      }
      return json({ ok: true, temp_f: f, fever });
    }
    case 'POST vitals': {
      const int = (v) => (v === '' || v == null ? null : Math.round(Number(v)));
      const sys = int(body.systolic), dia = int(body.diastolic), pulse = int(body.pulse), spo2 = int(body.spo2);
      if ((sys == null) !== (dia == null)) throw new BadRequest('Enter both blood pressure numbers, like 120 / 80.');
      if (sys != null && !(sys >= 50 && sys <= 300 && dia >= 20 && dia <= 200 && sys > dia)) throw new BadRequest('Check the blood pressure: the top number is the bigger one, like 120 / 80.');
      if (pulse != null && !(pulse >= 20 && pulse <= 250)) throw new BadRequest('Enter a heart rate between 20 and 250.');
      if (spo2 != null && !(spo2 >= 50 && spo2 <= 100)) throw new BadRequest('Enter an oxygen level between 50 and 100%.');
      if (sys == null && pulse == null && spo2 == null) throw new BadRequest('Enter at least one reading.');
      const now = localParts(new Date(), (await getTz(env)) || 'UTC');
      const vDate = isDate(body.date) ? body.date : now.date;
      await db.prepare('INSERT INTO vitals(date, time, systolic, diastolic, pulse, spo2, note, created_at, created_by) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(vDate, isTime(body.time) ? body.time : now.time, sys, dia, pulse, spo2,
          text(body.note, 500), new Date().toISOString(), text(body.by, 40)).run();
      if (sys != null) ctx.waitUntil(bpHoldAlert(env, vDate));
      return json({ ok: true });
    }
    case 'POST weight': {
      let kg = Number(body.weight);
      if (body.unit === 'lb') kg = kg / 2.20462;
      if (!(kg >= 20 && kg <= 300)) throw new BadRequest('Enter a weight in kg or lb.');
      const now = localParts(new Date(), (await getTz(env)) || 'UTC');
      await db.prepare('INSERT INTO weights(date, time, kg, note, created_at, created_by) VALUES(?, ?, ?, ?, ?, ?)')
        .bind(isDate(body.date) ? body.date : now.date, isTime(body.time) ? body.time : now.time, Math.round(kg * 100) / 100,
          text(body.note, 500), new Date().toISOString(), text(body.by, 40)).run();
      return json({ ok: true });
    }
    case 'DELETE weight':
      await db.prepare('DELETE FROM weights WHERE id = ?').bind(Number(id)).run();
      return json({ ok: true });
    case 'DELETE vitals':
      await db.prepare('DELETE FROM vitals WHERE id = ?').bind(Number(id)).run();
      return json({ ok: true });
    case 'DELETE temp':
      await db.prepare('DELETE FROM temps WHERE id = ?').bind(Number(id)).run();
      return json({ ok: true });

    // Circle of care: everyone on the care team, with who to call for fevers and warning signs.
    case 'POST contacts': {
      const vals = [required(text(body.name, 80), 'Name'), text(body.role, 60), text(body.org, 100), text(body.phone, 40),
        text(body.phone2, 40), text(body.email, 120), text(body.notes, 1000), body.urgent ? 1 : 0];
      if (body.id) {
        await db.prepare('UPDATE contacts SET name = ?, role = ?, org = ?, phone = ?, phone2 = ?, email = ?, notes = ?, urgent = ? WHERE id = ?')
          .bind(...vals, Number(body.id)).run();
      } else {
        await db.prepare('INSERT INTO contacts(name, role, org, phone, phone2, email, notes, urgent) VALUES(?, ?, ?, ?, ?, ?, ?, ?)').bind(...vals).run();
      }
      return json({ ok: true });
    }
    case 'DELETE contacts':
      await db.prepare('DELETE FROM contacts WHERE id = ?').bind(Number(id)).run();
      return json({ ok: true });

    // Bowel movements, with the 7-type stool scale (1 = hard lumps … 7 = watery).
    case 'POST bowel': {
      const type = [1, 2, 3, 4, 5, 6, 7].includes(Number(body.type)) ? Number(body.type) : null;
      const now = localParts(new Date(), (await getTz(env)) || 'UTC');
      const blood = body.blood ? 1 : 0, black = body.black ? 1 : 0;
      await db.prepare(`INSERT INTO bowel(date, time, type, amount, strain, blood, black, note, created_at, created_by)
        VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(isDate(body.date) ? body.date : now.date, isTime(body.time) ? body.time : now.time, type,
          ['small', 'medium', 'large'].includes(body.amount) ? body.amount : '', body.strain ? 1 : 0, blood, black,
          text(body.note, 500), new Date().toISOString(), text(body.by, 40)).run();
      if (blood || black) {
        ctx.waitUntil(alertCaregivers(env, {
          title: '⚠️ Blood in a bowel movement',
          body: `${text(body.by, 40) || 'Someone'} logged a bowel movement with ${black ? 'black or tarry stool' : 'blood'}. Call the care team.`,
          tag: 'bowel', url: '/',
        }));
      }
      return json({ ok: true });
    }
    case 'DELETE bowel':
      await db.prepare('DELETE FROM bowel WHERE id = ?').bind(Number(id)).run();
      return json({ ok: true });

    // Symptom episodes: started now (timer running until stopped) or logged afterwards with a length.
    case 'POST episodes': {
      const name = required(text(body.name, 60), 'What the symptom was');
      const severity = body.severity === 'major' ? 'major' : 'minor';
      const minutesAgo = Math.max(0, Math.min(7 * 1440, Number(body.minutes_ago) || 0));
      const started = new Date(Date.now() - minutesAgo * 60e3);
      const length = Number(body.duration_min);
      // A length ends it; "no_length" saves it as over with no length noted (ended at the start time).
      const ended = length > 0 ? new Date(started.getTime() + Math.min(length, 1440) * 60e3) : body.no_length ? started : null;
      const at = localParts(started, (await getTz(env)) || 'UTC');
      await db.prepare(`INSERT INTO episodes(date, time, name, severity, area, note, started_at, ended_at, created_by)
        VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(at.date, at.time, name, severity, text(body.area, 60), text(body.note, 500), started.toISOString(),
          ended ? ended.toISOString() : null, text(body.by, 40)).run();
      if (DIZZY.test(name)) ctx.waitUntil(bpHoldAlert(env, at.date));
      return json({ ok: true });
    }
    case 'POST stop': {
      await db.prepare('UPDATE episodes SET ended_at = ?, note = CASE WHEN ? != \'\' THEN ? ELSE note END WHERE id = ? AND ended_at IS NULL')
        .bind(new Date().toISOString(), text(body.note, 500), text(body.note, 500), Number(id)).run();
      return json({ ok: true });
    }
    case 'DELETE episodes':
      await db.prepare('DELETE FROM episodes WHERE id = ?').bind(Number(id)).run();
      return json({ ok: true });

    case 'POST checkin': {
      const s = body.symptoms || {};
      const symptoms = {};
      for (const k of ['fatigue', 'numbness', 'nausea', 'breath', 'dizzy']) {
        if ([0, 1, 2, 3, 4].includes(s[k])) symptoms[k] = s[k];
      }
      // Last night's sleep, 0 (terrible) to 10 (great), from the morning check-in.
      if (Number.isInteger(s.sleep_score) && s.sleep_score >= 0 && s.sleep_score <= 10) symptoms.sleep_score = s.sleep_score;
      for (const [k, allowed] of Object.entries(CHECKIN_CHOICES)) {
        if (allowed.includes(s[k])) symptoms[k] = s[k];
      }
      const areas = (body.areas || []).map((a) => text(a, 30)).filter(Boolean).slice(0, 12);
      const flags = (body.flags || []).filter((f) => WARNING_FLAGS.includes(f));
      const now = localParts(new Date(), (await getTz(env)) || 'UTC');
      // Updating today's check-in changes it in place, so a corrected answer replaces the old one in the report.
      // Warning signs already reported are kept, and only new ones alert caregivers.
      const old = body.id ? await db.prepare('SELECT flags, time FROM checkins WHERE id = ?').bind(Number(body.id)).first() : null;
      const oldFlags = old ? JSON.parse(old.flags) : [];
      const newFlags = flags.filter((f) => !oldFlags.includes(f));
      if (old) {
        await db.prepare('UPDATE checkins SET time = ?, symptoms = ?, areas = ?, flags = ?, note = ?, created_by = ? WHERE id = ?')
          .bind(isTime(body.time) ? body.time : old.time, JSON.stringify(symptoms), JSON.stringify(areas), JSON.stringify([...oldFlags, ...newFlags]),
            text(body.note, 1000), text(body.by, 40), Number(body.id)).run();
      } else {
        await db.prepare('INSERT INTO checkins(date, time, symptoms, areas, flags, note, created_at, created_by) VALUES(?, ?, ?, ?, ?, ?, ?, ?)')
          .bind(isDate(body.date) ? body.date : now.date, isTime(body.time) ? body.time : now.time,
            JSON.stringify(symptoms), JSON.stringify(areas), JSON.stringify(flags), text(body.note, 1000),
            new Date().toISOString(), text(body.by, 40)).run();
      }
      if (symptoms.dizzy >= 1) ctx.waitUntil(bpHoldAlert(env, isDate(body.date) ? body.date : now.date));
      if (newFlags.length) {
        ctx.waitUntil(alertCaregivers(env, {
          title: '⚠️ Warning sign reported',
          body: `${text(body.by, 40) || 'Someone'} reported: ${newFlags.join('; ')}. Call the care team now.`,
          tag: 'warning', url: '/',
        }));
      }
      return json({ ok: true });
    }
    case 'DELETE checkin':
      await db.prepare('DELETE FROM checkins WHERE id = ?').bind(Number(id)).run();
      return json({ ok: true });

    case 'POST exercise': {
      const minutes = Math.round(Number(body.minutes));
      if (!(minutes > 0 && minutes <= 600)) throw new BadRequest('Enter between 1 and 600 minutes.');
      const now = localParts(new Date(), (await getTz(env)) || 'UTC');
      await db.prepare('INSERT INTO exercise(date, time, minutes, activity, note, created_at, created_by) VALUES(?, ?, ?, ?, ?, ?, ?)')
        .bind(isDate(body.date) ? body.date : now.date, isTime(body.time) ? body.time : now.time, minutes,
          text(body.activity, 40), text(body.note, 500), new Date().toISOString(), text(body.by, 40)).run();
      return json({ ok: true });
    }
    case 'DELETE exercise':
      await db.prepare('DELETE FROM exercise WHERE id = ?').bind(Number(id)).run();
      return json({ ok: true });

    case 'POST water': {
      const ml = Math.round(Number(body.ml));
      if (!(ml > 0 && ml <= 5000)) throw new BadRequest('Enter an amount between 1 and 5,000 mL.');
      const now = localParts(new Date(), (await getTz(env)) || 'UTC');
      await db.prepare('INSERT INTO water(date, time, ml, label, created_at, created_by) VALUES(?, ?, ?, ?, ?, ?)')
        .bind(isDate(body.date) ? body.date : now.date, isTime(body.time) ? body.time : now.time, ml,
          text(body.label, 30), new Date().toISOString(), text(body.by, 40)).run();
      return json({ ok: true });
    }
    case 'DELETE water':
      await db.prepare('DELETE FROM water WHERE id = ?').bind(Number(id)).run();
      return json({ ok: true });

    case 'POST pain': {
      const score = Number(body.score);
      if (!Number.isInteger(score) || score < 0 || score > 10) throw new BadRequest('Pick a pain score from 0 to 10.');
      const now = localParts(new Date(), (await getTz(env)) || 'UTC');
      const date = isDate(body.date) ? body.date : now.date;
      const time = isTime(body.time) ? body.time : now.time;
      await db.prepare('INSERT INTO pain(date, time, score, note, created_at, created_by) VALUES(?, ?, ?, ?, ?, ?)')
        .bind(date, time, score, text(body.note, 1000), new Date().toISOString(), text(body.by, 40)).run();
      return json({ ok: true });
    }
    case 'DELETE pain':
      await db.prepare('DELETE FROM pain WHERE id = ?').bind(Number(id)).run();
      return json({ ok: true });

    case 'POST meds':
      await saveMed(db, body);
      return json({ ok: true });
    // After a refill: the new amount on hand.
    case 'POST refill': {
      const left = num(body.pills_left);
      if (left == null || left < 0 || left > 100000) throw new BadRequest('Enter how many are on hand now.');
      await db.prepare('UPDATE meds SET pills_left = ? WHERE id = ?').bind(left, Number(id)).run();
      return json({ ok: true });
    }
    case 'POST import': {
      // All rows are checked first, then written together: a bad row means nothing is imported.
      const rows = Array.isArray(body.meds) ? body.meds.slice(0, 200) : [];
      if (!rows.length) throw new BadRequest('No medications to import.');
      await db.batch(rows.map((m) => medStatement(db, m)));
      return json({ ok: true, count: rows.length });
    }
    // Logged doses are never deleted. A medicine that has any is taken off the lists instead
    // (status "removed"), so its doses stay in the history and the report; one with none is deleted.
    case 'DELETE meds': {
      const used = await db.prepare('SELECT COUNT(*) AS n FROM dose_log WHERE med_id = ?').bind(Number(id)).first();
      if (used?.n) {
        await db.prepare("UPDATE meds SET status = 'removed', active = 0 WHERE id = ?").bind(Number(id)).run();
        return json({ ok: true, kept: used.n });
      }
      await db.prepare('DELETE FROM meds WHERE id = ? AND NOT EXISTS (SELECT 1 FROM dose_log WHERE med_id = ?)').bind(Number(id), Number(id)).run();
      return json({ ok: true, kept: 0 });
    }

    case 'POST appts':
      await saveAppt(db, body);
      return json({ ok: true });
    case 'DELETE appts':
      await db.prepare('DELETE FROM appts WHERE id = ?').bind(Number(id)).run();
      return json({ ok: true });

    case 'POST log':
      await (id ? editDose(db, Number(id), body) : logDose(db, body));
      return json({ ok: true });
    case 'DELETE log': {
      const row = await db.prepare('SELECT * FROM dose_log WHERE id = ?').bind(Number(id)).first();
      if (row) {
        await db.prepare('DELETE FROM dose_log WHERE id = ?').bind(row.id).run();
        if (row.status === 'taken') {
          const med = await db.prepare('SELECT pills_per_dose FROM meds WHERE id = ?').bind(row.med_id).first();
          if (med) await usePills(db, row.med_id, -(row.amount ?? med.pills_per_dose));
        }
      }
      return json({ ok: true });
    }

    case 'POST journal': {
      const tz = (await getTz(env)) || 'UTC';
      const date = isDate(body.date) ? body.date : localParts(new Date(), tz).date;
      const feeling = [1, 2, 3, 4, 5].includes(Number(body.feeling)) ? Number(body.feeling) : null;
      const note = text(body.text, 4000);
      if (!note && !feeling) throw new BadRequest('Write a note or pick how you’re feeling.');
      await db.prepare('INSERT INTO journal(date, text, feeling, created_at, created_by) VALUES(?, ?, ?, ?, ?)')
        .bind(date, note, feeling, new Date().toISOString(), text(body.by, 40)).run();
      return json({ ok: true });
    }
    case 'DELETE journal':
      await db.prepare('DELETE FROM journal WHERE id = ?').bind(Number(id)).run();
      return json({ ok: true });

    // ---------- SOS ----------
    case 'POST sos': {
      const test = body.test ? 1 : 0;
      // Pressed again while the last one is still waiting: alert again now, same SOS.
      let row = await db.prepare(`SELECT id FROM sos WHERE ended_at IS NULL AND acked_at IS NULL AND test = ?
        AND started_at >= datetime('now', '-60 minutes') ORDER BY id DESC LIMIT 1`).bind(test).first();
      if (row) await db.prepare('UPDATE sos SET last_sent_at = NULL WHERE id = ?').bind(row.id).run();
      else row = { id: (await db.prepare('INSERT INTO sos(by, test) VALUES(?, ?)').bind(text(body.by, 40), test).run()).meta.last_row_id };
      const sent = await sosAlert(env, row.id);
      return json({ ok: true, id: row.id, sent });
    }
    case 'POST sosloc': {
      const lat = Number(body.lat), lon = Number(body.lon), acc = Number(body.accuracy);
      if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) throw new BadRequest('Bad location.');
      await db.prepare('UPDATE sos SET lat = ?, lon = ?, accuracy = ? WHERE id = ?')
        .bind(lat, lon, Number.isFinite(acc) ? Math.round(acc) : null, Number(body.id)).run();
      return json({ ok: true });
    }
    case 'POST sosack':
      await db.prepare(`UPDATE sos SET acked_at = datetime('now'), acked_by = ? WHERE id = ? AND acked_at IS NULL`).bind(text(body.by, 40), Number(body.id)).run();
      return json({ ok: true });
    case 'POST sosend': {
      const row = await getSos(db, Number(body.id));
      if (!row) throw new BadRequest('That SOS is gone.');
      await db.prepare(`UPDATE sos SET ended_at = datetime('now') WHERE id = ? AND ended_at IS NULL`).bind(row.id).run();
      if (!row.acked_at && !row.ended_at) {
        await pushSos(env, { title: `✓ ${row.by || 'They'} pressed “I’m OK”`, body: `The ${row.test ? 'practice ' : ''}SOS is cancelled.`, tag: `sos-${row.id}-ok`, url: '/' });
      }
      return json({ ok: true });
    }
    case 'GET sos':
      return json({ sos: await getSos(db, Number(url.searchParams.get('id')) || null) });

    case 'POST subscribe': {
      const s = body.subscription || {};
      if (!/^https:\/\//.test(s.endpoint || '') || !s.keys?.p256dh || !s.keys?.auth) throw new BadRequest('Invalid subscription.');
      await db.prepare(`INSERT INTO subscriptions(endpoint, p256dh, auth, label, meds, appts, missed, pain, sos)
        VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, label = excluded.label,
          meds = excluded.meds, appts = excluded.appts, missed = excluded.missed, pain = excluded.pain, sos = excluded.sos`)
        .bind(s.endpoint, s.keys.p256dh, s.keys.auth, text(body.label, 60),
          body.meds === false ? 0 : 1, body.appts === false ? 0 : 1, body.missed ? 1 : 0, body.pain ? 1 : 0, body.sos ? 1 : 0).run();
      return json({ ok: true });
    }
    case 'POST unsubscribe':
      await db.prepare('DELETE FROM subscriptions WHERE endpoint = ?').bind(text(body.endpoint, 2000)).run();
      return json({ ok: true });
    case 'POST test-push': {
      const sub = await db.prepare('SELECT * FROM subscriptions WHERE endpoint = ?').bind(text(body.endpoint, 2000)).first();
      if (!sub) throw new BadRequest('This device is not signed up for reminders yet.');
      const status = await sendPush(sub, {
        title: 'Test reminder', body: 'Reminders are working on this device. 💛', tag: 'test', url: '/',
      }, env);
      if (status === 404 || status === 410) {
        await db.prepare('DELETE FROM subscriptions WHERE endpoint = ?').bind(sub.endpoint).run();
      }
      return json({ ok: status >= 200 && status < 300, status });
    }
  }
  return json({ error: 'not_found' }, 404);
}

// Check-in answers that aren't 0–4 scales, and the warning signs that need an urgent call.
const CHECKIN_CHOICES = {
  bowels: ['normal', 'constipated', 'diarrhea', 'none'],
  sleep: ['great', 'good', 'ok', 'poor', 'very_poor'],
  appetite: ['great', 'good', 'ok', 'poor', 'very_poor'],
  mood: ['great', 'good', 'ok', 'low', 'very_low'],
};
const WARNING_FLAGS = [
  'Back pain with leg weakness or numbness',
  'Swollen or painful leg',
  'Chest pain or sudden shortness of breath',
  'Shaking chills',
  'Unusual bleeding or bruising',
  'Confusion or extreme drowsiness',
];

// A blood pressure medicine with a hold rule: the day's latest top number under its limit, together with
// dizziness or lightheadedness that day (check-in or a logged symptom). Caregivers are told once a day.
const DIZZY = /dizz|light.?head/i;
async function bpHoldAlert(env, date) {
  const db = env.DB;
  const meds = (await db.prepare("SELECT name, bp_hold_below FROM meds WHERE bp_hold_below IS NOT NULL AND active = 1 AND status != 'removed'").all()).results;
  if (!meds.length) return;
  const bp = await db.prepare('SELECT systolic, diastolic FROM vitals WHERE date = ? AND systolic IS NOT NULL ORDER BY time DESC, id DESC LIMIT 1').bind(date).first();
  const hit = bp ? meds.filter((m) => bp.systolic < m.bp_hold_below) : [];
  if (!hit.length) return;
  const checkins = (await db.prepare('SELECT symptoms FROM checkins WHERE date = ?').bind(date).all()).results;
  const episodes = (await db.prepare('SELECT name FROM episodes WHERE date = ?').bind(date).all()).results;
  if (!checkins.some((c) => (JSON.parse(c.symptoms).dizzy || 0) >= 1) && !episodes.some((e) => DIZZY.test(e.name))) return;
  const key = `bp_alert:${date}`;
  if (await db.prepare('SELECT 1 FROM settings WHERE key = ?').bind(key).first()) return;
  await db.prepare('INSERT INTO settings(key, value) VALUES(?, ?)').bind(key, `${bp.systolic}/${bp.diastolic}`).run();
  await alertCaregivers(env, {
    title: '⚠️ Low blood pressure with dizziness',
    body: `BP ${bp.systolic}/${bp.diastolic} and dizzy or lightheaded. Hold ${hit.map((m) => m.name).join(' and ')} and call the care team.`,
    tag: 'bp', url: '/',
  });
}

// Urgent pushes go to phones that asked for "tell me if…" alerts (the caregiver setting).
async function alertCaregivers(env, message) {
  const subs = (await env.DB.prepare('SELECT * FROM subscriptions WHERE missed = 1').all()).results;
  await Promise.allSettled(subs.map((s) => sendPush(s, message, env)));
}

// ---------- SOS ----------
// One SOS by id, or the latest one from the last 2 hours. Times are sent as ISO so each phone shows its own time.
async function getSos(db, id) {
  const row = id ? await db.prepare('SELECT * FROM sos WHERE id = ?').bind(id).first()
    : await db.prepare("SELECT * FROM sos WHERE started_at >= datetime('now', '-2 hours') ORDER BY id DESC LIMIT 1").first();
  if (!row) return null;
  const iso = (t) => (t ? `${t.replace(' ', 'T')}Z` : null);
  return { ...row, started_at: iso(row.started_at), acked_at: iso(row.acked_at), ended_at: iso(row.ended_at), last_sent_at: iso(row.last_sent_at) };
}
// SOS alerts go to phones with "SOS alerts" on. If no phone has it on, phones with caregiver alerts get them, so an SOS never goes nowhere.
async function pushSos(env, message) {
  const db = env.DB;
  let subs = (await db.prepare('SELECT * FROM subscriptions WHERE sos = 1').all()).results;
  if (!subs.length) subs = (await db.prepare('SELECT * FROM subscriptions WHERE missed = 1').all()).results;
  let ok = 0;
  const gone = [];
  await Promise.allSettled(subs.map(async (s) => {
    const status = await sendPush(s, message, env);
    if (status >= 200 && status < 300) ok++;
    else if (status === 404 || status === 410) gone.push(s.endpoint);
  }));
  if (gone.length) await db.batch(gone.map((e) => db.prepare('DELETE FROM subscriptions WHERE endpoint = ?').bind(e)));
  return ok;
}
// Sends (or sends again) the alert for one SOS, at most once every 50 seconds, until someone taps "I'm on it"
// or it's cancelled. A real one keeps going for an hour; a practice one stops after 3.
async function sosAlert(env, id) {
  const db = env.DB;
  const claim = await db.prepare(`UPDATE sos SET alerts = alerts + 1, last_sent_at = datetime('now')
    WHERE id = ? AND acked_at IS NULL AND ended_at IS NULL AND (last_sent_at IS NULL OR last_sent_at <= datetime('now', '-50 seconds'))
      AND alerts < CASE WHEN test = 1 THEN 3 ELSE 60 END`).bind(id).run();
  if (claim.meta.changes !== 1) return 0;
  const row = await getSos(db, id);
  const at = fmtTime(localParts(new Date(row.started_at), (await getTz(env)) || 'UTC').time);
  const who = row.by || 'Someone';
  const mins = Math.round((Date.now() - Date.parse(row.started_at)) / 60e3);
  return pushSos(env, {
    title: row.test ? `🧪 Practice SOS from ${who}` : `🆘 ${who} pressed SOS`,
    body: `${row.alerts > 1 ? `Still waiting: pressed ${mins} min ago (${at}).` : `At ${at}.`} Open Care and tap “I’m on it” to stop these alerts.${row.lat != null ? ' Location attached.' : ''}`,
    tag: `sos-${id}-${row.alerts}`, url: `/?sos=${id}`, urgent: true,
  });
}

async function getTz(env) {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = 'timezone'").first();
  return row?.value || null;
}

// One check-in per part of the day (morning, afternoon, evening): the latest answers count (older copies came from updates before they were edited in place),
// but any warning sign reported that day is kept.
const checkinPart = (time) => (time < '12:00' ? 'morning' : time < '17:00' ? 'afternoon' : 'evening');
function oneCheckinADay(list) {
  const byDay = new Map();
  for (const c of list) {
    const key = `${c.date} ${checkinPart(c.time)}`;
    const prev = byDay.get(key);
    byDay.set(key, prev ? { ...c, flags: [...new Set([...prev.flags, ...c.flags])] } : c);
  }
  return [...byDay.values()];
}

async function loadState(env) {
  const db = env.DB;
  const tz = await getTz(env);
  const today = localParts(new Date(), tz || 'UTC').date;
  const since = addDays(today, -60);
  const [meds, appts, logs, journal, subs, pain, water, waterSettings, exercise, temps, checkins, episodes, contacts, bowel, vitals, weights] = await db.batch([
    db.prepare('SELECT * FROM meds ORDER BY active DESC, name COLLATE NOCASE'),
    db.prepare('SELECT * FROM appts ORDER BY at'),
    db.prepare('SELECT * FROM dose_log WHERE date >= ? ORDER BY date, time').bind(since),
    db.prepare('SELECT * FROM journal WHERE date >= ? ORDER BY created_at DESC').bind(since),
    db.prepare('SELECT endpoint, label, meds, appts, missed, pain, sos FROM subscriptions ORDER BY created_at'),
    db.prepare('SELECT * FROM pain WHERE date >= ? ORDER BY date, time').bind(since),
    db.prepare('SELECT * FROM water WHERE date >= ? ORDER BY date, time').bind(since),
    db.prepare("SELECT key, value FROM settings WHERE key IN ('water_containers', 'water_goal', 'exercise_goal', 'care_team', 'fever_f', 'visit_questions', 'temp_unit', 'sos', 'patient_name')"),
    db.prepare('SELECT * FROM exercise WHERE date >= ? ORDER BY date, time').bind(since),
    db.prepare('SELECT * FROM temps WHERE date >= ? ORDER BY date, time').bind(since),
    db.prepare('SELECT * FROM checkins WHERE date >= ? ORDER BY date, time').bind(since),
    db.prepare('SELECT * FROM episodes WHERE date >= ? OR ended_at IS NULL ORDER BY started_at').bind(since),
    db.prepare('SELECT * FROM contacts ORDER BY urgent DESC, name COLLATE NOCASE'),
    db.prepare('SELECT * FROM bowel WHERE date >= ? ORDER BY date, time').bind(since),
    db.prepare('SELECT * FROM vitals WHERE date >= ? ORDER BY date, time').bind(since),
    // Weight goes back further than the rest, so slow loss over months shows up.
    db.prepare('SELECT * FROM weights WHERE date >= ? ORDER BY date, time').bind(addDays(today, -365)),
  ]);
  const setting = (key) => waterSettings.results.find((r) => r.key === key)?.value;
  return {
    timezone: tz,
    vapidPublicKey: env.VAPID_PUBLIC_KEY || null,
    calendarToken: await calendarToken(env.CODE_HASH),
    patientName: setting('patient_name') || '',
    meds: meds.results.map((m) => ({ ...m, times: JSON.parse(m.times), days: JSON.parse(m.days), slots: JSON.parse(m.slots || '[]') })),
    appts: appts.results.map((a) => ({ ...a, remind: JSON.parse(a.remind) })),
    logs: logs.results,
    journal: journal.results,
    devices: subs.results,
    pain: pain.results,
    painTimes: await getPainTimes(env),
    water: water.results,
    waterContainers: setting('water_containers') ? JSON.parse(setting('water_containers')) : DEFAULT_CONTAINERS,
    waterGoal: setting('water_goal') ? Number(setting('water_goal')) : 2000,
    exercise: exercise.results,
    exerciseGoal: setting('exercise_goal') ? Number(setting('exercise_goal')) : 20,
    temps: temps.results,
    episodes: episodes.results,
    contacts: contacts.results,
    bowel: bowel.results,
    vitals: vitals.results,
    weights: weights.results,
    checkins: oneCheckinADay(checkins.results.map((c) => ({ ...c, symptoms: JSON.parse(c.symptoms), areas: JSON.parse(c.areas), flags: JSON.parse(c.flags) }))),
    careTeam: setting('care_team') ? JSON.parse(setting('care_team')) : { name: '', day: '', after: '' },
    feverF: setting('fever_f') ? Number(setting('fever_f')) : 100.4,
    tempUnit: setting('temp_unit') || 'C',
    questions: setting('visit_questions') ? JSON.parse(setting('visit_questions')) : [],
    sosContact: setting('sos') ? JSON.parse(setting('sos')) : null,
    sos: await getSos(db, null),
  };
}

const DEFAULT_CONTAINERS = [{ name: 'Glass', ml: 250 }, { name: 'Bottle', ml: 500 }];
const DEFAULT_PAIN_TIMES = ['09:00', '13:00', '17:00', '21:00'];

async function getPainTimes(env) {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = 'pain_times'").first();
  return row ? JSON.parse(row.value) : DEFAULT_PAIN_TIMES;
}

const UNITS = ['pill', 'mL', 'capful', 'packet', 'scoop', 'puff', 'patch', 'drop', 'dose'];

// Checks a medication and returns the statement that saves it (nothing is written yet).
function medStatement(db, b) {
  const name = required(text(b.name, 100), `Medication name${b.ext_id ? ` (${b.ext_id})` : ''}`);
  const kind = b.kind === 'clinic' ? 'clinic' : 'regular';
  const asNeeded = b.as_needed || kind === 'clinic' ? 1 : 0;
  // Times and their blister-pack slots travel together, sorted by time.
  const pairs = asNeeded ? [] : (b.times || []).map((t, i) => [t, text((b.slots || [])[i], 8).toUpperCase()])
    .filter(([t]) => isTime(t)).sort((x, y) => x[0].localeCompare(y[0]))
    .filter(([t], i, all) => i === 0 || all[i - 1][0] !== t);
  // "Before chemo" medicines get their times from chemo appointments instead.
  let chemoBefore = 'chemo_before' in b && b.chemo_before !== '' && b.chemo_before != null && !asNeeded ? Math.round(Number(b.chemo_before)) : null;
  if (chemoBefore != null && !(chemoBefore >= 0 && chemoBefore <= 600)) chemoBefore = 60;
  if (!asNeeded && !pairs.length && chemoBefore == null) throw new BadRequest(`Add at least one time for ${name}, or mark it "as needed".`);
  let days = [...new Set((b.days || []).map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort();
  if (days.length === 7) days = [];
  const interval = Math.max(0, Math.min(90, Math.round(Number(b.interval_days) || 0)));
  if (interval > 1 && !isDate(b.start_date)) throw new BadRequest(`${name}: pick a start date so “every ${interval} days” knows where to count from.`);
  const status = ['active', 'confirm', 'hold'].includes(b.status) ? b.status : 'active';
  // Cycle and break fields are only changed when the form sends them (a CSV import leaves them alone).
  const cycle = 'cycle_on' in b;
  let cOn = Math.round(Number(b.cycle_on) || 0), cOff = Math.round(Number(b.cycle_off) || 0);
  if (!(cOn >= 1 && cOn <= 180 && cOff >= 1 && cOff <= 180)) { cOn = 0; cOff = 0; }
  if (cOn && !isDate(b.cycle_start)) throw new BadRequest(`${name}: pick day 1 of the cycle so Care knows where to count from.`);
  const bFrom = isDate(b.break_from) ? b.break_from : null, bTo = isDate(b.break_to) ? b.break_to : null;
  if (cycle && (bFrom == null) !== (bTo == null)) throw new BadRequest(`${name}: enter both the first and the last day of the break.`);
  if (bFrom && bTo < bFrom) throw new BadRequest(`${name}: the last day of the break is before the first day.`);
  const vals = [
    name, text(b.dose, 100), text(b.instructions, 300), JSON.stringify(pairs.map((p) => p[0])), JSON.stringify(days), asNeeded,
    num(b.pills_left), num(b.pills_per_dose) ?? 1, num(b.refill_at),
    isDate(b.start_date) ? b.start_date : null, isDate(b.end_date) ? b.end_date : null,
    b.active === false || status === 'hold' ? 0 : 1, text(b.about, 1500), UNITS.includes(b.unit) ? b.unit : 'pill',
    text(b.ext_id, 60) || null, text(b.generic, 100), interval, JSON.stringify(pairs.map((p) => p[1])), status,
    text(b.notes, 1000), kind, num(b.prn_min_hours), num(b.prn_max_day),
    ...(cycle ? [cOn, cOff, cOn ? b.cycle_start : null, bFrom, bTo] : []),
    ...('chemo_before' in b ? [chemoBefore] : []),
    ...('also_prn' in b ? [b.also_prn && !asNeeded ? 1 : 0] : []),
    ...('take_rules' in b ? [JSON.stringify((Array.isArray(b.take_rules) ? b.take_rules : []).map((c) => text(c, 24)).filter((c) => /^[a-z_]+$/.test(c)).slice(0, 20))] : []),
    ...('bp_hold_below' in b ? [Number(b.bp_hold_below) >= 60 && Number(b.bp_hold_below) <= 200 ? Math.round(Number(b.bp_hold_below)) : null] : []),
  ];
  const cols = 'name, dose, instructions, times, days, as_needed, pills_left, pills_per_dose, refill_at, start_date, end_date, active, about, unit, '
    + 'ext_id, generic, interval_days, slots, status, notes, kind, prn_min_hours, prn_max_day'
    + (cycle ? ', cycle_on, cycle_off, cycle_start, break_from, break_to' : '')
    + ('chemo_before' in b ? ', chemo_before' : '')
    + ('also_prn' in b ? ', also_prn' : '')
    + ('take_rules' in b ? ', take_rules' : '')
    + ('bp_hold_below' in b ? ', bp_hold_below' : '');
  if (b.id) {
    const set = cols.split(', ').map((c) => `${c} = ?`).join(', ');
    return db.prepare(`UPDATE meds SET ${set} WHERE id = ?`).bind(...vals, Number(b.id));
  }
  return db.prepare(`INSERT INTO meds(${cols}) VALUES(${vals.map(() => '?').join(', ')})`).bind(...vals);
}

const saveMed = (db, b) => medStatement(db, b).run();

async function saveAppt(db, b) {
  const title = required(text(b.title, 120), 'Appointment name');
  if (!isDate(b.date) || !isTime(b.time)) throw new BadRequest('Pick a date and time.');
  const remind = [...new Set((b.remind || []).map(Number).filter((m) => [10080, 1440, 120, 60, 30].includes(m)))];
  const vals = [title, `${b.date}T${b.time}`, text(b.location, 200), text(b.notes, 2000), JSON.stringify(remind)];
  if (b.id) {
    await db.prepare('UPDATE appts SET title = ?, at = ?, location = ?, notes = ?, remind = ? WHERE id = ?')
      .bind(...vals, Number(b.id)).run();
  } else {
    await db.prepare('INSERT INTO appts(title, at, location, notes, remind) VALUES(?, ?, ?, ?, ?)').bind(...vals).run();
  }
}

async function logDose(db, b) {
  const medId = Number(b.med_id);
  if (!isDate(b.date) || !/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(b.time || '')) throw new BadRequest('Bad dose time.');
  if (!['taken', 'skipped'].includes(b.status)) throw new BadRequest('Bad status.');
  const med = await db.prepare('SELECT pills_per_dose FROM meds WHERE id = ?').bind(medId).first();
  if (!med) throw new BadRequest('That medication no longer exists.');
  const prev = await db.prepare('SELECT status, amount FROM dose_log WHERE med_id = ? AND date = ? AND time = ?')
    .bind(medId, b.date, b.time).first();
  // taken_time: when it was actually taken, if logged after the fact (local "HH:MM").
  const takenTime = b.status === 'taken' && isTime(b.taken_time) ? b.taken_time : null;
  // amount: pills taken this time, when it differs from the usual pills per dose.
  const amount = b.status === 'taken' && num(b.amount) > 0 ? Math.min(num(b.amount), 100) : null;
  await db.prepare(`INSERT INTO dose_log(med_id, date, time, status, logged_at, logged_by, taken_time, amount) VALUES(?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(med_id, date, time) DO UPDATE SET status = excluded.status, logged_at = excluded.logged_at,
      logged_by = excluded.logged_by, taken_time = excluded.taken_time, amount = excluded.amount`)
    .bind(medId, b.date, b.time, b.status, new Date().toISOString(), text(b.by, 40), takenTime, amount).run();
  const used = (status, amt) => (status === 'taken' ? amt ?? med.pills_per_dose : 0);
  const delta = used(b.status, amount) - used(prev?.status, prev?.amount);
  if (delta) await usePills(db, medId, delta);
}

// Changes when a taken dose was taken, and how much. A scheduled dose keeps its slot and day;
// an as-needed or extra dose can move to another day too.
async function editDose(db, id, b) {
  const row = await db.prepare('SELECT * FROM dose_log WHERE id = ?').bind(id).first();
  if (!row) throw new BadRequest('That dose was already removed.');
  if (row.status !== 'taken') throw new BadRequest('Only taken doses can be changed.');
  if (!isTime(b.taken_time)) throw new BadRequest('Enter the time it was taken.');
  const med = await db.prepare('SELECT pills_per_dose FROM meds WHERE id = ?').bind(row.med_id).first();
  const amount = b.amount === undefined ? row.amount : num(b.amount) > 0 ? Math.min(num(b.amount), 100) : null;
  let { date, time } = row;
  if (row.time.length === 8) {
    if (isDate(b.date)) date = b.date;
    // Extra doses are keyed by their time (with seconds so several can share a minute).
    const used = new Set((await db.prepare('SELECT time FROM dose_log WHERE med_id = ? AND date = ? AND id != ?')
      .bind(row.med_id, date, id).all()).results.map((r) => r.time));
    let sec = 0;
    while (sec < 59 && used.has(`${b.taken_time}:${String(sec).padStart(2, '0')}`)) sec++;
    time = `${b.taken_time}:${String(sec).padStart(2, '0')}`;
  }
  await db.prepare('UPDATE dose_log SET date = ?, time = ?, taken_time = ?, amount = ? WHERE id = ?')
    .bind(date, time, b.taken_time, amount, id).run();
  const usual = med?.pills_per_dose ?? 1;
  const delta = (amount ?? usual) - (row.amount ?? usual);
  if (delta && med) await usePills(db, row.med_id, delta);
}

// Counts pills off the supply on hand (a negative number puts them back).
function usePills(db, medId, pills) {
  return db.prepare('UPDATE meds SET pills_left = MAX(0, pills_left - ?) WHERE id = ? AND pills_left IS NOT NULL')
    .bind(pills, medId).run();
}

// ---------- reminders (runs every minute) ----------

export async function runReminders(env, now = new Date()) {
  const db = env.DB;
  const tz = await getTz(env);
  const subs = (await db.prepare('SELECT * FROM subscriptions').all()).results;
  // SOS alerts repeat every minute until someone answers.
  try {
    const open = (await db.prepare("SELECT id FROM sos WHERE acked_at IS NULL AND ended_at IS NULL AND started_at >= datetime('now', '-65 minutes')").all()).results;
    for (const s of open) await sosAlert(env, s.id);
  } catch (e) { console.error('sos', e); }
  if (!tz || !subs.length) return;

  const L = localParts(now, tz);
  const yesterday = addDays(L.date, -1);
  const [medsR, logsR, apptsR] = await db.batch([
    db.prepare('SELECT * FROM meds WHERE active = 1'),
    db.prepare('SELECT med_id, date, time FROM dose_log WHERE date >= ?').bind(yesterday),
    db.prepare('SELECT * FROM appts WHERE at >= ?').bind(yesterday),
  ]);
  const logged = new Set(logsR.results.map((r) => `${r.med_id}|${r.date}|${r.time}`));

  const due = [];
  for (const med of medsR.results) {
    const label = [med.name, med.dose].filter(Boolean).join(' ');
    if (!med.as_needed) {
      for (const date of [yesterday, L.date]) {
        const slots = med.chemo_before == null ? JSON.parse(med.slots || '[]') : [];
        for (const [i, t] of doseTimes(med, date, apptsR.results).entries()) {
          if (logged.has(`${med.id}|${date}|${t}`)) continue;
          // Premeds: once one is logged that day, no reminder even if the appointment time moved.
          if (med.chemo_before != null && logsR.results.some((r) => r.med_id === med.id && r.date === date)) continue;
          const age = L.ms - wallMs(date, t);
          if (age >= 0 && age < 15 * MIN) {
            due.push({ key: `dose:${med.id}:${date}:${t}`, kind: 'meds', group: `dose:${date}:${t}:${slots[i] || ''}`, t, slot: slots[i] || '', short: med.name,
              line: med.instructions ? `${label} — ${med.instructions}` : label });
          } else if (age >= 30 * MIN && age < 90 * MIN) {
            due.push({ key: `missed:${med.id}:${date}:${t}`, kind: 'missed', group: `missed:${date}:${t}`, t, line: label });
          }
        }
      }
    }
    if (med.pills_left != null && med.refill_at != null && med.pills_left <= med.refill_at && L.time >= '10:00') {
      due.push({ key: `refill:${med.id}:${L.date}`, kind: 'meds', group: `refill:${med.id}`,
        line: `${label}: ${med.pills_left} left. Time to call in a refill.` });
    }
  }
  for (const a of apptsR.results) {
    const start = wallMs(a.at.slice(0, 10), a.at.slice(11, 16));
    for (const m of JSON.parse(a.remind)) {
      const age = L.ms - (start - m * MIN);
      if (age >= 0 && age < 15 * MIN && L.ms < start) {
        due.push({ key: `appt:${a.id}:${a.at}:${m}`, kind: 'appts', group: `appt:${a.id}:${m}`, appt: a, m });
      }
    }
  }
  // Pain check-ins, skipped if a rating was entered in the last hour.
  const recentPain = await db.prepare('SELECT id FROM pain WHERE created_at >= ?')
    .bind(new Date(now.getTime() - 60 * MIN).toISOString()).first();
  if (!recentPain) {
    for (const t of await getPainTimes(env)) {
      const age = L.ms - wallMs(L.date, t);
      if (age >= 0 && age < 15 * MIN) due.push({ key: `pain:${L.date}:${t}`, kind: 'pain', group: `pain:${L.date}:${t}` });
    }
  }
  if (L.time === '03:00') await db.prepare("DELETE FROM sent_log WHERE sent_at < datetime('now', '-8 days')").run();
  if (!due.length) return;

  // Claim each reminder in sent_log first; only the ones newly inserted get sent.
  const claims = await db.batch(due.map((d) => db.prepare('INSERT OR IGNORE INTO sent_log(key) VALUES(?)').bind(d.key)));
  const fresh = due.filter((_, i) => claims[i].meta.changes === 1);

  const groups = new Map();
  for (const d of fresh) {
    if (!groups.has(d.group)) groups.set(d.group, []);
    groups.get(d.group).push(d);
  }
  const messages = [...groups.entries()].map(([group, items]) => ({ kind: items[0].kind, ...buildMessage(group, items) }));

  const gone = new Set();
  await Promise.allSettled(messages.flatMap((msg) =>
    subs.filter((s) => s[msg.kind] === 1).map(async (s) => {
      const { kind, ...payload } = msg;
      const status = await sendPush(s, payload, env);
      if (status === 404 || status === 410) gone.add(s.endpoint);
      else if (status >= 300) console.warn('push failed', status, s.label);
    }),
  ));
  if (gone.size) {
    await db.batch([...gone].map((e) => db.prepare('DELETE FROM subscriptions WHERE endpoint = ?').bind(e)));
  }
  return messages;
}

// Pharmacy blister-pack slot codes.
const PACK_NAMES = { BK: 'Breakfast', LU: 'Lunch', SP: 'Supper', BD: 'Bedtime', HS: 'Bedtime' };

function buildMessage(group, items) {
  const first = items[0];
  if (group.startsWith('dose:')) {
    // A whole blister pack due together becomes one short reminder.
    const pack = items.every((i) => i.slot && i.slot === first.slot) ? (PACK_NAMES[first.slot] || first.slot) : null;
    return {
      title: pack ? `💊 ${fmtTime(first.t)} ${pack} blister pack` : `💊 ${fmtTime(first.t)} medication${items.length > 1 ? 's' : ''}`,
      body: pack ? `${items.length} medicine${items.length > 1 ? 's' : ''}: ${items.map((i) => i.short).join(', ')}` : items.map((i) => i.line).join('\n'),
      tag: group, url: '/?tab=today',
    };
  }
  if (group.startsWith('missed:')) {
    return {
      title: 'Not checked off yet',
      body: `${items.map((i) => i.line).join(', ')} (${fmtTime(first.t)}) hasn't been marked as taken.`,
      tag: group, url: '/?tab=today',
    };
  }
  if (group.startsWith('pain:')) {
    return { title: 'How is your pain right now?', body: 'Tap to rate it from 0 to 10.', tag: group, url: '/?pain=1' };
  }
  if (group.startsWith('refill:')) {
    return { title: 'Refill reminder', body: first.line, tag: group, url: `/?refill=${group.split(':')[1]}` };
  }
  const { appt, m } = first;
  const when = m >= 10080 ? 'in one week' : m >= 1440 ? 'tomorrow'
    : m >= 60 ? `in ${m / 60} hour${m > 60 ? 's' : ''}` : `in ${m} minutes`;
  const date = m >= 1440 ? `${fmtDate(appt.at.slice(0, 10))}, ` : '';
  return {
    title: `📅 Appointment ${when}`,
    body: `${appt.title}: ${date}${fmtTime(appt.at.slice(11, 16))}${appt.location ? ` · ${appt.location}` : ''}`,
    tag: group, url: '/?tab=appts',
  };
}
