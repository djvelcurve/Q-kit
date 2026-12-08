/* ---- fitclub.js ---- */
/* The weekly challenge of the Fitness Club Q-App, readable and loggable from other apps (Fascicle shows it after a
 * workout). Format and rules are the Fitness Club's own; this module only reads and writes them:
 *   - Weeks are ISO weeks in UTC, key '2026w49'.
 *   - The challenge library is published by a group admin as `<prefix>-library` (service DOCUMENT), encrypted for the
 *     Challenges group. Without one the built-in library below applies. A week resolves to a frozen snapshot, then the
 *     admin's plan, then the rotation through the active challenges (categories interleaved).
 *   - The library stays private. For everyone else an admin publishes a "showcase" of the RUNNING week only,
 *     `<prefix>-week-<week>` (unencrypted, one challenge), once the week has begun – Fascicle bundles it with the
 *     admin's first backup of the week. Future weeks are never public. Only showcases by group admins count.
 *   - New members: a token holder asks to join the closed group (JOIN_GROUP), an admin invites them (INVITE_TO_GROUP),
 *     which makes the request a membership. A holder who was invited first joins at once.
 *   - Each member's result is ONE document per week, `<prefix>-cr-<week>`, encrypted for the same group:
 *     { v:1, week, cid, value, note, ts, loggedDays? }. Optional UTC dates record individually verified days; legacy totals may have unattributed days. `value` is the week's total, so logging more means publishing a new total.
 * Taking part needs the club token and membership in the group (only members can decrypt).
 * The built-in library must stay identical to RAW_LIB in the Fitness Club app – test/fitclub.test.cjs compares them. */
(function (K) {
  'use strict';
  var U = K.util, B = K.bridge;

  var CLUB = { app: 'Fitness Club', assetId: 18, groupId: 869, minTokens: 1, prefix: 'fitnessclub', service: 'DOCUMENT', inviteSeconds: 604800 };
  var UNITS = ['reps', 'min', 'km', 'days'], CATS = ['s', 'e', 'c', 'm', 'h'];
  var LANGS = ['en', 'de', 'es'];

  /* Row: [id, unit, target, category, EN title, EN text, DE title, DE text, ES title, ES text]
   * Categories: s strength · c core · e endurance · m mobility · h habits */
  var RAW = [
    ['pushups-300', 'reps', 300, 's', '300 push-ups', 'Spread them over the week. Knee push-ups count too.', '300 Liegestütze', 'Über die Woche verteilt. Knie-Liegestütze zählen auch.', '300 flexiones', 'Repártelas en la semana. Las de rodillas también cuentan.'],
    ['squats-500', 'reps', 500, 's', '500 squats', 'Bodyweight squats, as deep as you can control.', '500 Kniebeugen', 'Mit Körpergewicht, so tief du kontrolliert kommst.', '500 sentadillas', 'Con peso corporal, a la profundidad que controles.'],
    ['lunges-300', 'reps', 300, 's', '300 lunges', 'Alternate legs; every rep on each side counts.', '300 Ausfallschritte', 'Beine abwechseln, jede Wiederholung pro Seite zählt.', '300 zancadas', 'Alterna piernas; cada repetición por lado cuenta.'],
    ['burpees-200', 'reps', 200, 's', '200 burpees', 'Break them into small sets if you need to.', '200 Burpees', 'Gern in kleinen Sätzen.', '200 burpees', 'Divídelos en series pequeñas si hace falta.'],
    ['dips-200', 'reps', 200, 's', '200 dips', 'On a chair, bench or step.', '200 Dips', 'Am Stuhl, an der Bank oder Stufe.', '200 fondos', 'En una silla, banco o escalón.'],
    ['pike-150', 'reps', 150, 's', '150 pike push-ups', 'Hips high, head towards the floor – for strong shoulders.', '150 Pike-Liegestütze', 'Hüfte hoch, Kopf Richtung Boden – für starke Schultern.', '150 flexiones pike', 'Cadera alta, cabeza hacia el suelo: hombros fuertes.'],
    ['bridges-400', 'reps', 400, 's', '400 glute bridges', 'Squeeze at the top for a second.', '400 Glute Bridges', 'Oben kurz anspannen und halten.', '400 puentes de glúteo', 'Aprieta un segundo arriba.'],
    ['calves-600', 'reps', 600, 's', '600 calf raises', 'On a step for full range, one or both legs.', '600 Wadenheben', 'Auf einer Stufe für vollen Bewegungsumfang, ein- oder beidbeinig.', '600 elevaciones de talón', 'En un escalón para rango completo, a una o dos piernas.'],
    ['rows-200', 'reps', 200, 's', '200 rows', 'Band, backpack or table rows – pull your shoulder blades together.', '200 Rudern', 'Mit Band, Rucksack oder unter dem Tisch – Schulterblätter zusammenziehen.', '200 remos', 'Con banda, mochila o bajo una mesa: junta los omóplatos.'],
    ['wallsit-15', 'min', 15, 's', '15 minutes of wall sit', 'Add up every wall sit you hold this week.', '15 Minuten Wandsitzen', 'Zähl jede Wandsitz-Einheit der Woche zusammen.', '15 minutos de sentadilla en pared', 'Suma cada sentadilla isométrica de la semana.'],
    ['stepups-400', 'reps', 400, 's', '400 step-ups', 'Stairs or a sturdy bench; each leg counts.', '400 Step-ups', 'Treppe oder stabile Bank, jedes Bein zählt.', '400 subidas al escalón', 'Escaleras o banco firme; cada pierna cuenta.'],
    ['jumpsquats-200', 'reps', 200, 's', '200 jump squats', 'Land softly and quietly.', '200 Sprungkniebeugen', 'Weich und leise landen.', '200 sentadillas con salto', 'Aterriza suave y en silencio.'],
    ['pullups-60', 'reps', 60, 's', '60 pull-ups', 'Negatives or band-assisted reps count.', '60 Klimmzüge', 'Negative oder mit Band unterstützte zählen.', '60 dominadas', 'Cuentan las negativas o con banda.'],
    ['plank-20', 'min', 20, 'c', '20 minutes of plank', 'Add up every plank you hold this week.', '20 Minuten Plank', 'Zähl jede Plank-Einheit der Woche zusammen.', '20 minutos de plancha', 'Suma cada plancha que hagas esta semana.'],
    ['sideplank-10', 'min', 10, 'c', '10 minutes of side plank', 'Both sides count towards the total.', '10 Minuten Seitstütz', 'Beide Seiten zählen zur Summe.', '10 minutos de plancha lateral', 'Ambos lados suman al total.'],
    ['situps-400', 'reps', 400, 'c', '400 sit-ups or crunches', 'Pick the version your back likes.', '400 Sit-ups oder Crunches', 'Nimm die Variante, die dein Rücken mag.', '400 abdominales', 'Elige la versión que le siente bien a tu espalda.'],
    ['hollow-8', 'min', 8, 'c', '8 minutes of hollow hold', 'Lower back pressed to the floor.', '8 Minuten Hollow Hold', 'Unterer Rücken bleibt am Boden.', '8 minutos de hollow hold', 'Zona lumbar pegada al suelo.'],
    ['climbers-1000', 'reps', 1000, 'c', '1,000 mountain climbers', 'Each knee drive counts as one.', '1.000 Mountain Climbers', 'Jedes Knie zählt einzeln.', '1.000 escaladores', 'Cada rodilla cuenta como una.'],
    ['legraises-300', 'reps', 300, 'c', '300 leg raises', 'Slow on the way down.', '300 Beinheben', 'Langsam absenken.', '300 elevaciones de piernas', 'Baja despacio.'],
    ['deadbug-400', 'reps', 400, 'c', '400 dead bugs', 'Opposite arm and leg; each side counts.', '400 Dead Bugs', 'Gegengleich Arm und Bein, jede Seite zählt.', '400 dead bugs', 'Brazo y pierna opuestos; cada lado cuenta.'],
    ['walk-25', 'km', 25, 'e', '25 km on foot', 'Walking, hiking or running – all distance counts.', '25 km zu Fuß', 'Gehen, Wandern oder Laufen – jede Strecke zählt.', '25 km a pie', 'Caminar, senderismo o correr: todo cuenta.'],
    ['cardio-150', 'min', 150, 'e', '150 minutes of cardio', 'Bike, swim, row, dance – anything that gets your heart rate up.', '150 Minuten Ausdauer', 'Rad, Schwimmen, Rudern, Tanzen – alles, was den Puls hebt.', '150 minutos de cardio', 'Bici, nadar, remo, baile: todo lo que suba el pulso.'],
    ['run-20', 'km', 20, 'e', '20 km running', 'Any pace, as many runs as you like.', '20 km Laufen', 'Jedes Tempo, beliebig viele Läufe.', '20 km corriendo', 'A cualquier ritmo, en las salidas que quieras.'],
    ['bike-60', 'km', 60, 'e', '60 km by bike', 'Commutes count.', '60 km mit dem Rad', 'Arbeitswege zählen.', '60 km en bici', 'Los trayectos al trabajo cuentan.'],
    ['steps-5', 'days', 5, 'e', '5 days with 10,000 steps', 'Count the days you reach 10,000 steps.', '5 Tage mit 10.000 Schritten', 'Zähl die Tage, an denen du 10.000 Schritte schaffst.', '5 días con 10.000 pasos', 'Cuenta los días que llegues a 10.000 pasos.'],
    ['stairs-30', 'min', 30, 'e', '30 minutes of stairs', 'Take every staircase you find.', '30 Minuten Treppen', 'Nimm jede Treppe, die du findest.', '30 minutos de escaleras', 'Sube cada escalera que encuentres.'],
    ['swim-3', 'km', 3, 'e', '3 km swimming', 'Any stroke.', '3 km Schwimmen', 'Jeder Schwimmstil zählt.', '3 km nadando', 'Cualquier estilo.'],
    ['rope-30', 'min', 30, 'e', '30 minutes jump rope', 'Jumping jacks count if you have no rope.', '30 Minuten Seilspringen', 'Ohne Seil zählen Hampelmänner.', '30 minutos de comba', 'Sin cuerda cuentan los saltos de tijera.'],
    ['hiit-60', 'min', 60, 'e', '60 minutes of HIIT', 'Short intervals, full effort, real rests.', '60 Minuten HIIT', 'Kurze Intervalle, volle Kraft, echte Pausen.', '60 minutos de HIIT', 'Intervalos cortos, esfuerzo total, descansos reales.'],
    ['dance-120', 'min', 120, 'e', '2 hours of dancing', 'Kitchen floor counts.', '2 Stunden Tanzen', 'Die Küche zählt auch.', '2 horas de baile', 'La cocina también cuenta.'],
    ['commute-4', 'days', 4, 'e', '4 days of active commuting', 'Walk or bike at least part of the way.', '4 Tage aktiv unterwegs', 'Zumindest einen Teil des Weges zu Fuß oder mit dem Rad.', '4 días de trayecto activo', 'Camina o pedalea al menos parte del camino.'],
    ['mobility-7', 'days', 7, 'm', '10 minutes of mobility, every day', 'Stretching or mobility work, at least 10 minutes a day.', 'Täglich 10 Minuten Mobility', 'Dehnen oder Mobility, mindestens 10 Minuten am Tag.', '10 minutos de movilidad al día', 'Estiramientos o movilidad, al menos 10 minutos diarios.'],
    ['yoga-120', 'min', 120, 'm', '2 hours of yoga', 'Any style, any length of session.', '2 Stunden Yoga', 'Jeder Stil, jede Einheitslänge.', '2 horas de yoga', 'Cualquier estilo y duración.'],
    ['hips-5', 'days', 5, 'm', 'Hip mobility on 5 days', '10 minutes for hips: lunge stretch, 90/90, pigeon.', '5 Tage Hüft-Mobility', '10 Minuten für die Hüfte: Ausfallschritt-Dehnung, 90/90, Taube.', 'Movilidad de cadera 5 días', '10 minutos: estiramiento en zancada, 90/90, paloma.'],
    ['deepsquat-30', 'min', 30, 'm', '30 minutes in a deep squat', 'Add up the time you rest in a deep squat.', '30 Minuten tiefe Hocke', 'Zähl die Zeit zusammen, die du in der tiefen Hocke verbringst.', '30 minutos en sentadilla profunda', 'Suma el tiempo que pases en sentadilla profunda.'],
    ['shoulders-5', 'days', 5, 'm', 'Shoulder mobility on 5 days', '10 minutes: circles, wall slides, band pull-aparts.', '5 Tage Schulter-Mobility', '10 Minuten: Kreisen, Wall Slides, Band Pull-aparts.', 'Movilidad de hombros 5 días', '10 minutos: círculos, deslizamientos en pared, aperturas con banda.'],
    ['mealwalk-5', 'days', 5, 'm', 'A walk after a meal on 5 days', '10 minutes of easy walking after eating.', '5 Tage Spaziergang nach dem Essen', '10 Minuten locker gehen nach einer Mahlzeit.', 'Paseo tras comer 5 días', '10 minutos de paseo tranquilo después de comer.'],
    ['water-7', 'days', 7, 'h', '2 litres of water a day', 'Count the days you drink at least 2 litres.', '2 Liter Wasser am Tag', 'Zähl die Tage mit mindestens 2 Litern.', '2 litros de agua al día', 'Cuenta los días que bebas al menos 2 litros.'],
    ['sleep-5', 'days', 5, 'h', '5 nights with 7 hours of sleep', 'Recovery is training too.', '5 Nächte mit 7 Stunden Schlaf', 'Erholung ist auch Training.', '5 noches con 7 horas de sueño', 'Descansar también es entrenar.'],
    ['nosugar-5', 'days', 5, 'h', '5 days without added sugar', 'Skip sweets and sugary drinks.', '5 Tage ohne zugesetzten Zucker', 'Ohne Süßes und gesüßte Getränke.', '5 días sin azúcar añadido', 'Sin dulces ni bebidas azucaradas.'],
    ['veg-5', 'days', 5, 'h', '5 portions of fruit and veg on 5 days', 'Count the days you reach five portions.', '5 Tage mit 5 Portionen Obst und Gemüse', 'Zähl die Tage, an denen du fünf Portionen schaffst.', '5 raciones de fruta y verdura, 5 días', 'Cuenta los días que llegues a cinco raciones.'],
    ['noscreen-5', 'days', 5, 'h', 'No screens before bed on 5 days', 'Put the phone away an hour before sleep.', '5 Abende ohne Bildschirm vor dem Schlafen', 'Handy eine Stunde vor dem Schlafen weglegen.', '5 noches sin pantallas antes de dormir', 'Deja el móvil una hora antes de dormir.'],
    ['cook-5', 'days', 5, 'h', 'Cook at home on 5 days', 'A proper home-cooked meal counts.', '5 Tage selbst kochen', 'Eine richtige selbstgekochte Mahlzeit zählt.', 'Cocinar en casa 5 días', 'Cuenta una comida casera de verdad.'],
    ['outdoors-7', 'days', 7, 'h', '20 minutes outdoors every day', 'Daylight and fresh air, any weather.', 'Täglich 20 Minuten draußen', 'Tageslicht und frische Luft, bei jedem Wetter.', '20 minutos al aire libre cada día', 'Luz natural y aire fresco, haga el tiempo que haga.'],
    ['breathing-7', 'days', 7, 'h', '5 minutes of breathing every day', 'Slow nasal breathing or box breathing.', 'Täglich 5 Minuten Atemübung', 'Langsame Nasenatmung oder Box Breathing.', '5 minutos de respiración al día', 'Respiración nasal lenta o respiración cuadrada.'],
    ['noalcohol-7', 'days', 7, 'h', 'An alcohol-free week', 'Count every day without alcohol.', 'Eine Woche ohne Alkohol', 'Zähl jeden Tag ohne Alkohol.', 'Una semana sin alcohol', 'Cuenta cada día sin alcohol.'],
    ['standup-5', 'days', 5, 'h', 'Stand up every hour on 5 days', 'Break long sitting at least once an hour.', '5 Tage stündlich aufstehen', 'Langes Sitzen mindestens einmal pro Stunde unterbrechen.', 'Levantarse cada hora 5 días', 'Interrumpe el tiempo sentado al menos una vez por hora.'],
    ['journal-5', 'days', 5, 'h', 'Training log on 5 days', 'Write down what you did and how it felt.', '5 Tage Trainingstagebuch', 'Aufschreiben, was du gemacht hast und wie es sich angefühlt hat.', 'Diario de entreno 5 días', 'Anota qué hiciste y cómo te sentiste.']
  ];

  function cfg(o) { return Object.assign({}, CLUB, o || {}); }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function validNumber(v, min) { var n = Number(v); return v !== '' && v !== null && v !== undefined && Number.isFinite(n) && n >= (min || 0) && n <= 1e9; }

  /* ---------- weeks (UTC) ---------- */
  function week(d) {
    d = d || new Date();
    var x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
    var day = x.getUTCDay() || 7; x.setUTCDate(x.getUTCDate() + 4 - day);
    var y = x.getUTCFullYear();
    var w = Math.ceil(((x - Date.UTC(y, 0, 1)) / 864e5 + 1) / 7);
    return { y: y, w: w, key: y + 'w' + String(w).padStart(2, '0') };
  }
  function daysLeft(d) { d = d || new Date(); return 7 - ((d.getUTCDay() + 6) % 7); }
  function weekSerial(key) {
    if (!/^\d{4}w\d{2}$/.test(key)) return NaN;
    var p = key.split('w').map(Number), d = new Date(Date.UTC(p[0], 0, 4));
    d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7) + (p[1] - 1) * 7);
    return week(d).key === key ? Math.floor(d.getTime() / 6048e5) : NaN;
  }
  // As in the club: the old rotation up to 2026w40, then without a skipped slot at New Year.
  function rotationSerial(key) {
    var p = key.split('w').map(Number);
    return key < '2026w40' ? p[0] * 53 + p[1] : weekSerial(key) - weekSerial('2026w40') + 2026 * 53 + 40;
  }

  /* ---------- library ---------- */
  function builtin() {
    return { v: 2, schedule: {}, challenges: RAW.map(function (r) {
      return { id: r[0], unit: r[1], target: r[2], cat: r[3], active: true, t: { en: [r[4], r[5]], de: [r[6], r[7]], es: [r[8], r[9]] } };
    }) };
  }
  /* Clean a published library. Throws when nothing usable is left (like the club). */
  function normLib(o, now) {
    if (!o || !Array.isArray(o.challenges)) throw K.error('INVALID', 'missing "challenges" list');
    var seen = new Set(), challenges = [];
    o.challenges.forEach(function (c) {
      if (!c || typeof c !== 'object') return;
      var id = String(c.id || '').trim().slice(0, 80);
      if (!id || ['__proto__', 'constructor', 'prototype'].indexOf(id) >= 0 || seen.has(id)) return;
      seen.add(id);
      if (!validNumber(c.target, 0.000001) || (c.unit === 'days' && (Number(c.target) > 7 || !Number.isInteger(Number(c.target))))) throw K.error('INVALID', 'Invalid challenge target: ' + id);
      var t0 = {};
      LANGS.forEach(function (l) { var v = c.t && c.t[l]; if (Array.isArray(v) && v[0]) t0[l] = [String(v[0]).slice(0, 90), String(v[1] || '').slice(0, 400)]; });
      if (!t0.en) { var any = t0.de || t0.es; if (!any) return; t0.en = any; }
      challenges.push({ id: id, unit: UNITS.indexOf(c.unit) >= 0 ? c.unit : 'reps', target: Number(c.target),
        cat: CATS.indexOf(c.cat) >= 0 ? c.cat : 's', active: c.active !== false, t: t0 });
    });
    if (!challenges.length) throw K.error('INVALID', 'no valid challenges');
    var schedule = {};
    Object.keys(o.schedule || {}).forEach(function (k) {
      var v = o.schedule[k];
      if (Number.isFinite(weekSerial(k)) && typeof v === 'string' && challenges.some(function (c) { return c.id === v; })) schedule[k] = v;
    });
    var snapshots = {}, current = weekSerial(week(now).key);
    Object.keys(o.snapshots || {}).forEach(function (k) {
      if (!Number.isFinite(weekSerial(k)) || weekSerial(k) > current) return;
      try { snapshots[k] = normLib({ challenges: [o.snapshots[k]] }).challenges[0]; } catch (e) { /* skip */ }
    });
    return { v: 3, challenges: challenges, schedule: schedule, snapshots: snapshots };
  }
  function rotation(lib) {
    var act = lib.challenges.filter(function (c) { return c.active !== false; });
    var by = CATS.map(function (c) { return act.filter(function (x) { return x.cat === c; }); })
      .concat([act.filter(function (x) { return CATS.indexOf(x.cat) < 0; })]);
    var out = [];
    for (var i = 0; out.length < act.length; i++) by.forEach(function (g) { if (g[i]) out.push(g[i]); });
    return out;
  }
  function resolve(key, lib) {
    lib = lib || builtin();
    if (lib.snapshots && lib.snapshots[key]) return { item: lib.snapshots[key], source: 'plan' };
    var id = lib.schedule && lib.schedule[key];
    var it = id && lib.challenges.find(function (c) { return c.id === id; });
    if (it) return { item: it, source: 'plan' };
    var rot = rotation(lib);
    return rot.length ? { item: rot[((rotationSerial(key) % rot.length) + rot.length) % rot.length], source: 'rotation' } : null;
  }
  /* The challenge of a week as plain data: { id, week, title, desc, target, unit, cat, source }. */
  function challenge(lib, key, lang) {
    key = key || week().key;
    var r = resolve(key, lib);
    if (!r) return null;
    var t = r.item.t || {}, tx = (t[lang] && t[lang][0]) ? t[lang] : (t.en || ['', '']);
    return { id: r.item.id, week: key, title: tx[0], desc: tx[1] || '', target: r.item.target, unit: r.item.unit, cat: r.item.cat, source: r.source };
  }

  /* ---------- results ---------- */
  function resultId(key, o) { return cfg(o).prefix + '-cr-' + key; }
  // Dates are explicit evidence, never inferred from the revision timestamp.
  function normalizeLoggedDays(days, wk, value) {
    if (!Array.isArray(days) || days.length > value || days.length > 7) return null;
    var seen = new Set();
    for (var day of days) {
      if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
      var d = new Date(day + 'T00:00:00Z');
      if (!Number.isFinite(d.getTime()) || d.toISOString().slice(0,10) !== day || week(d).key !== wk || seen.has(day)) return null;
      seen.add(day);
    }
    return Array.from(seen).sort();
  }
  function dayEvidence(result, day) {
    if (!result || !result.value) return 'not-counted';
    var dates = result.loggedDays || [];
    if (dates.indexOf(day) >= 0) return 'counted';
    if (dates.length === result.value) return 'not-counted';
    var stamp = new Date(result.ts);
    // A legacy/manual total revised today may include today; do not assume either way.
    return !result.ts || !Number.isFinite(stamp.getTime()) || stamp.toISOString().slice(0,10) >= day ? 'unknown' : 'not-counted';
  }
  /* A result counts only for this week's challenge, with a sane value for its unit. */
  function normResult(obj, ch) {
    if (!obj || !ch || obj.week !== ch.week || obj.cid !== ch.id || !validNumber(obj.value)) return null;
    var v = Number(obj.value);
    if (ch.unit === 'days' && v > 7) return null;
    if ((ch.unit === 'reps' || ch.unit === 'days') && !Number.isInteger(v)) return null;
    var result = { week: obj.week, cid: obj.cid, value: v, note: String(obj.note || '').slice(0, 140), ts: Number(obj.ts) || 0 };
    if (ch.unit === 'days' && obj.loggedDays !== undefined) {
      var dates = normalizeLoggedDays(obj.loggedDays, ch.week, v);
      if (!dates) return null;
      result.loggedDays = dates;
    }
    return result;
  }
  /* Steps of a unit for inputs and rounding: whole reps/days, tenths of minutes/km. */
  function step(unit) { return unit === 'km' || unit === 'min' ? 0.1 : 1; }
  function addTo(total, add, unit) {
    var s = step(unit), v = Math.round((Number(total || 0) + Number(add || 0)) / s) * s;
    v = Math.round(v * 10) / 10;
    return unit === 'days' ? Math.min(7, Math.max(0, v)) : Math.max(0, v);
  }

  /* ---------- Qortal ---------- */
  /* Token balance and group membership of an address: { tokens, member, ok, pending, invited }.
   * pending: asked to join, waiting for an admin. invited: an admin invited them, joining is immediate. */
  async function membership(address, o) {
    var c = cfg(o);
    var rows = await B.api('/assets/balances?address=' + U.enc(address) + '&assetid=' + c.assetId + '&excludeZero=true&limit=0');
    if (!Array.isArray(rows)) throw K.error('INVALID', 'Unexpected balance answer');
    var tokens = rows.filter(function (r) { return r && r.address === address && Number(r.assetId) === c.assetId; })
      .reduce(function (a, r) { return a + (Number(r.balance) || 0); }, 0);
    var out = { tokens: tokens, member: false, ok: false, pending: false, invited: false };
    if (tokens < c.minTokens) return out;
    var groups = await B.api('/groups/member/' + U.enc(address));
    out.member = Array.isArray(groups) && groups.some(function (g) { return Number(g.groupId) === c.groupId; });
    out.ok = out.member;
    if (!out.member) {
      var both = await Promise.all([
        B.api('/groups/joinrequests/address/' + U.enc(address)).catch(function () { return []; }),
        B.api('/groups/invites/' + U.enc(address)).catch(function () { return []; })
      ]);
      out.pending = Array.isArray(both[0]) && both[0].some(function (r) { return Number(r.groupId) === c.groupId; });
      out.invited = Array.isArray(both[1]) && both[1].some(function (r) { return Number(r.groupId) === c.groupId && (!r.expiry || Number(r.expiry) > Date.now()); });
    }
    return out;
  }

  async function fetch64(name, identifier, c) {
    try {
      var d = await B.api('/arbitrary/' + c.service + '/' + U.enc(name) + '/' + U.enc(identifier) + '?encoding=base64', 60000);
      return typeof d === 'string' ? d.trim() : null;
    } catch (e) {
      if (e.code === 'HTTP' && (e.status === 404 || e.status === 400)) return null;
      if (!B.canWrite) throw e;
      var r = await B.request({ action: 'FETCH_QDN_RESOURCE', name: name, service: c.service, identifier: identifier, encoding: 'base64' }, 120000);
      return typeof r === 'string' ? r : (r && r.data64) || null;
    }
  }
  /* Read a document encrypted for the group. null when it does not exist. (K.crypto fetches a missing group key.) */
  async function readGroupDoc(name, identifier, o) {
    var c = cfg(o), data = await fetch64(name, identifier, c);
    if (!data) return null;
    return JSON.parse(U.utf8b64(await K.crypto.decryptFromGroup(c.groupId, data, false)));
  }
  async function readPlainDoc(name, identifier, o) {
    var data = await fetch64(name, identifier, cfg(o));
    return data ? JSON.parse(U.utf8b64(data)) : null;
  }
  async function admins(o) {
    var c = cfg(o), r = await B.api('/groups/members/' + c.groupId + '?onlyAdmins=true&limit=0');
    if (!r || !Array.isArray(r.members)) throw K.error('INVALID', 'Unexpected group answer');
    return r.members.filter(function (m) { return m && m.member && m.isAdmin !== false; }).map(function (m) { return m.member; });
  }
  async function adminNames(o) {
    var addrs = await admins(o);
    var lists = await U.pool(addrs, 4, async function (a) {
      var rows = await B.api('/names/address/' + U.enc(a));
      return Array.isArray(rows) ? rows.map(function (x) { return x && x.name; }).filter(Boolean) : [];
    });
    return Array.from(new Set([].concat.apply([], lists)));
  }
  async function isAdmin(address, o) { return !!address && (await admins(o)).indexOf(address) >= 0; }

  async function newestByAdmins(id, names, c) {
    return (await K.qdn.search({ service: c.service, identifier: id, prefix: false, names: names, limit: 20 }))
      .filter(function (r) { return r.identifier === id && names.indexOf(r.name) >= 0; })
      .sort(function (a, b) { return (b.updated || b.created || 0) - (a.updated || a.created || 0); });
  }

  /* The club's library: { lib, source: 'club' | 'builtin', by? }. Falls back to the built-in one only when the club has
   * not published any; a published library that cannot be read is an error (its weeks may differ). Members only. */
  async function library(o) {
    var c = cfg(o), id = c.prefix + '-library', names = await adminNames(c);
    if (!names.length) return { lib: builtin(), source: 'builtin' };
    var found = await newestByAdmins(id, names, c);
    for (var i = 0; i < found.length; i++) {
      try { return { lib: normLib(await readGroupDoc(found[i].name, id, c)), source: 'club', by: found[i].name }; } catch (e) { /* next */ }
    }
    if (found.length) throw K.error('UNAVAILABLE', 'The club library could not be read');
    return { lib: builtin(), source: 'builtin' };
  }

  /* ---------- showcase: the running week for everyone ---------- */
  function showcaseId(key, o) { return cfg(o).prefix + '-week-' + key; }
  /* The public document for one week: only that week's challenge, all languages. */
  function showcaseDoc(lib, key) {
    var r = resolve(key, lib);
    if (!r) throw K.error('INVALID', 'No challenge for ' + key);
    var it = r.item;
    return { v: 1, kind: 'challenge-week', week: key, challenge: { id: it.id, unit: it.unit, target: it.target, cat: it.cat, t: clone(it.t) } };
  }
  /* A resource for PUBLISH_QDN_RESOURCE or PUBLISH_MULTIPLE_QDN_RESOURCES (disableEncrypt: stays public when bundled
   * with encrypted resources). Only for the week that is running – never ahead. */
  function showcaseResource(name, lib, key, o) {
    var c = cfg(o);
    key = key || week().key;
    if (key !== week().key) throw K.error('INVALID', 'Only the running week can be shown');
    if (!name) throw K.error('NO_NAME', 'Publishing needs a registered name');
    return { name: name, service: c.service, identifier: showcaseId(key, c), data64: U.b64utf8(JSON.stringify(showcaseDoc(lib, key))),
      title: c.app + ' ' + key, disableEncrypt: true };
  }
  /* The showcase of a week as a challenge ({..., source: 'showcase'}), or null when no admin published one. */
  async function readShowcase(key, lang, o) {
    var c = cfg(o);
    key = key || week().key;
    var id = showcaseId(key, c), names = await adminNames(c);
    if (!names.length) return null;
    var found = await newestByAdmins(id, names, c);
    for (var i = 0; i < found.length; i++) {
      try {
        var doc = await readPlainDoc(found[i].name, id, c);
        if (!doc || doc.week !== key || !doc.challenge) continue;
        var lib = normLib({ challenges: [Object.assign({}, doc.challenge, { active: true })] });
        var ch = challenge({ challenges: lib.challenges, schedule: {}, snapshots: {} }, key, lang);
        if (ch) { ch.source = 'showcase'; return ch; }
      } catch (e) { /* next */ }
    }
    return null;
  }
  /* Is the running week's showcase there and current? { exists, current } (current: same challenge as the library). */
  async function showcaseState(lib, o) {
    var key = week().key, ch = await readShowcase(key, 'en', o);
    if (!ch) return { exists: false, current: false };
    var want = resolve(key, lib).item;
    return { exists: true, current: ch.id === want.id && ch.target === want.target && ch.unit === want.unit };
  }

  /* ---------- joining ---------- */
  /* Join requests of token holders that no admin has answered yet: [{ address, tokens }]. */
  async function joinRequests(o) {
    var c = cfg(o);
    var all = await Promise.all([B.api('/groups/joinrequests/' + c.groupId), B.api('/groups/invites/group/' + c.groupId + '?limit=0').catch(function () { return []; })]);
    if (!Array.isArray(all[0])) throw K.error('INVALID', 'Unexpected join requests');
    var invited = new Set((Array.isArray(all[1]) ? all[1] : []).filter(function (r) { return r && (!r.expiry || Number(r.expiry) > Date.now()); }).map(function (r) { return r.invitee; }));
    var asking = all[0].map(function (r) { return r && r.joiner; }).filter(function (a) { return a && !invited.has(a); });
    var out = await U.pool(asking, 4, async function (a) {
      var rows = await B.api('/assets/balances?address=' + U.enc(a) + '&assetid=' + c.assetId + '&excludeZero=true&limit=0');
      var tokens = (Array.isArray(rows) ? rows : []).filter(function (r) { return r && r.address === a && Number(r.assetId) === c.assetId; })
        .reduce(function (s2, r) { return s2 + (Number(r.balance) || 0); }, 0);
      return { address: a, tokens: tokens };
    });
    return out.filter(function (r) { return r.tokens >= c.minTokens; });
  }
  function checkAnswer(res, what) {
    if (res === false || res == null) throw K.error('REJECTED', what + ' was not confirmed');
    if (typeof res === 'object' && res.error) throw K.error('REJECTED', String(res.error.message || res.error));
    return res;
  }
  /* Admin: let a holder in (answers their request). opts.request as in saveResult. */
  async function invite(address, o) {
    var c = cfg(o), send = c.request || function (p) { return B.request(p); };
    return checkAnswer(await send({ action: 'INVITE_TO_GROUP', groupId: c.groupId, inviteeAddress: address, inviteTime: c.inviteSeconds || 604800 }), 'The invite');
  }
  /* Holder: ask to join – immediate when already invited. */
  async function join(o) {
    var c = cfg(o), send = c.request || function (p) { return B.request(p); };
    return checkAnswer(await send({ action: 'JOIN_GROUP', groupId: c.groupId }), 'Joining');
  }

  /* Own result for a challenge. null = nothing logged yet; throws when it exists but cannot be read. */
  async function myResult(name, ch, o) {
    var obj = await readGroupDoc(name, resultId(ch.week, o), o);
    if(!obj)return null;
    var result=normResult(obj,ch);
    if(!result)throw K.error('INVALID','Published challenge result does not match the current challenge');
    return result;
  }

  // A read-back must match the submitted version or demonstrably supersede it.
  // Never infer success from the fee or from a locally cached total.
  function resultStatus(remote, submitted) {
    if (!submitted) return remote ? 'verified' : 'empty';
    if (!remote || remote.week !== submitted.week || remote.cid !== submitted.cid) return 'pending';
    if (remote.ts === submitted.ts && remote.value === submitted.value && remote.note === submitted.note && JSON.stringify(remote.loggedDays || []) === JSON.stringify(submitted.loggedDays || [])) return 'verified';
    return remote.ts > submitted.ts ? 'superseded' : 'pending';
  }
  async function verifyResult(name,ch,submitted,o) {
    try {
      var remote=await myResult(name,ch,o);
      return { status:resultStatus(remote,submitted), remote:remote };
    } catch(e) { return {status:'pending',remote:null,error:String(e.message||e)}; }
  }

  /* Publish a new weekly total. opts.request replaces the bridge call (apps that queue their confirmation dialogs). */
  async function saveResult(name, ch, value, note, o) {
    var c = cfg(o);
    if (!name) throw K.error('NO_NAME', 'Logging a result needs a registered name');
    var obj = normResult({ week: ch.week, cid: ch.id, value: value, loggedDays: c.loggedDays }, ch);
    if (!obj) throw K.error('INVALID', 'Invalid result for this challenge');
    if (ch.week !== week().key) throw K.error('INVALID', 'This challenge week is over');
    var body = { v: 1, week: ch.week, cid: ch.id, value: obj.value, note: String(note || '').slice(0, 140), ts: Number.isFinite(c.submittedAt) ? c.submittedAt : Date.now() };
    if (obj.loggedDays !== undefined) body.loggedDays = obj.loggedDays;
    var data64 = await K.crypto.encryptForGroup(c.groupId, body, false, { refreshCache: true });
    if (typeof data64 !== 'string' || !data64.length) throw K.error('INVALID', 'Encryption returned nothing');
    var send = c.request || function (p) { return B.request(p); };
    var res = await send({ action: 'PUBLISH_QDN_RESOURCE', name: name, service: c.service, identifier: resultId(ch.week, c), data64: data64 });
    // Some UIs answer a failed publish instead of rejecting it; an app's own request function may pass that through.
    checkAnswer(res, 'Publishing');
    return normResult(body, ch);
  }

  /* Everything an app needs for a small challenge card, in one call:
   * { state: 'ok' | 'nomember' | 'notoken', canLog, tokens, pending, invited, ch, source, result?, resultError?, daysLeft }
   * Members read the club library and their total. Everyone else gets the running week's showcase – or ch: null when
   * no admin has published it yet (show a teaser then). address may be empty (no account yet): state 'notoken'. */
  async function overview(address, name, lang, o) {
    var c = cfg(o), m = address ? await membership(address, c) : { tokens: 0, member: false, ok: false, pending: false, invited: false };
    var state = m.ok ? 'ok' : m.tokens >= c.minTokens ? 'nomember' : 'notoken';
    var out = { state: state, canLog: m.ok, tokens: m.tokens, pending: m.pending, invited: m.invited, daysLeft: daysLeft(), result: null, ch: null };
    if (m.ok) {
      try {
        var L = await library(c);
        out.source = L.source; out.ch = challenge(L.lib, week().key, lang);
      } catch (e) {
        // The own copy failed (key?) – show the showcase, but do not log against something unverified.
        out.ch = await readShowcase(week().key, lang, c); out.source = out.ch ? 'showcase' : null; out.resultError = e;
      }
      if (out.ch && !out.resultError && name) { try { out.result = await myResult(name, out.ch, c); } catch (e) { out.resultError = e; } }
      return out;
    }
    out.ch = await readShowcase(week().key, lang, c);
    out.source = out.ch ? 'showcase' : null;
    return out;
  }

  /* The links an app needs around the challenge (open them with OPEN_NEW_TAB). */
  function buyLink(o) { return 'qortal://APP/Q-Assets/trade/' + cfg(o).assetId; }
  function appLink(o) { return 'qortal://APP/' + encodeURIComponent(cfg(o).app); }

  K.fitclub = {
    CLUB: Object.freeze(Object.assign({}, CLUB)), UNITS: UNITS, CATS: CATS,
    week: week, daysLeft: daysLeft, weekSerial: weekSerial,
    builtin: builtin, normLib: normLib, rotation: rotation, resolve: resolve, challenge: challenge,
    resultId: resultId, normResult: normResult, normalizeLoggedDays: normalizeLoggedDays, dayEvidence: dayEvidence, step: step, addTo: addTo,
    membership: membership, adminNames: adminNames, readGroupDoc: readGroupDoc, library: library,
    myResult: myResult, saveResult: saveResult, verifyResult: verifyResult, resultStatus: resultStatus, overview: overview, appLink: appLink, buyLink: buyLink,
    admins: admins, isAdmin: isAdmin, showcaseId: showcaseId, showcaseDoc: showcaseDoc, showcaseResource: showcaseResource,
    readShowcase: readShowcase, showcaseState: showcaseState, joinRequests: joinRequests, invite: invite, join: join, _raw: function () { return clone(RAW); }
  };
})(QKit);
