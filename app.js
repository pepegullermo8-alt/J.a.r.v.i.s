"use strict";
/* Jarvis móvil: hora, agenda, alarmas, temporizadores y charla con Gemini. Todo se guarda solo en este celular. */
const $ = (id) => document.getElementById(id);
const L = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* sin espacio: se ignora */ } },
};
let agenda = L.get('jv_agenda', []), alarmas = L.get('jv_alarmas', []), chat = L.get('jv_chat', []);
const guardar = () => { L.set('jv_agenda', agenda); L.set('jv_alarmas', alarmas); L.set('jv_chat', chat.slice(-40)); };
const esAndroid = /Android/i.test(navigator.userAgent);
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const dos = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}`;
const NOMBRE = () => L.get('jv_nombre', '') || 'jefe';
const DIAS = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'];
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

/* ---------- entender horas, duraciones y fechas ---------- */
const NUMEROS = { un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, quince: 15, veinte: 20, treinta: 30, cuarenta: 40, cincuenta: 50, sesenta: 60 };
function parseDuracion(t0) {
  let t = norm(t0).replace(/\b(un|una|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|quince|veinte|treinta|cuarenta|cincuenta|sesenta)\b(?= (?:hora|minuto|segundo))/g, (m) => NUMEROS[m]);
  if (/media hora/.test(t)) return 1800;
  if (/cuarto de hora/.test(t)) return 900;
  let seg = 0, hit = false;
  const re = /(\d+(?:[.,]\d+)?) ?(horas?|hs?|minutos?|mins?|segundos?|segs?)\b/g; let m;
  while ((m = re.exec(t))) {
    const n = parseFloat(m[1].replace(',', '.')), u = m[2][0];
    seg += u === 'h' ? n * 3600 : u === 'm' ? n * 60 : n; hit = true;
  }
  if (hit && /y media/.test(t) && /hora/.test(t) && !/minuto/.test(t)) seg += 1800;
  return hit ? Math.round(seg) : null;
}
function parseHora(t0) {
  const t = norm(t0);
  if (/\bmediodia\b/.test(t)) return { h: 12, m: 0, marcador: 'pm', ini: t.search(/\bmediodia\b/), fin: t.search(/\bmediodia\b/) + 8 };
  if (/\bmedianoche\b/.test(t)) return { h: 0, m: 0, marcador: 'am', ini: t.search(/\bmedianoche\b/), fin: t.search(/\bmedianoche\b/) + 9 };
  let m = /\b(?:a|para|desde|hasta) (?:las|la) (\d{1,2}|una)\b(?:[:.h](\d{2}))?/.exec(t) || /\b(\d{1,2})[:.](\d{2})\b/.exec(t);
  if (!m) return null;
  let h = m[1] === 'una' ? 1 : parseInt(m[1], 10), min = m[2] ? parseInt(m[2], 10) : 0;
  if (h > 24 || min > 59) return null;
  let fin = m.index + m[0].length, resto = t.slice(fin), r;
  if ((r = /^ y media\b/.exec(resto))) { min = 30; fin += r[0].length; }
  else if ((r = /^ y cuarto\b/.exec(resto))) { min = 15; fin += r[0].length; }
  else if ((r = /^ menos cuarto\b/.exec(resto))) { h = (h + 23) % 24; min = 45; fin += r[0].length; }
  else if ((r = /^ y (\d{1,2})\b/.exec(resto)) && +r[1] < 60) { min = +r[1]; fin += r[0].length; }
  resto = t.slice(fin);
  let marcador = '';
  if ((r = /^ ?(am|a\.? ?m\.?|pm|p\.? ?m\.?|de la manana|de la tarde|de la noche|de la madrugada|en la manana|en la tarde|en la noche)\b\.?/.exec(resto))) { marcador = r[1].replace(/[.\s]/g, ''); fin += r[0].length; }
  return { h, m: min, marcador, ini: m.index, fin };
}
function horaConMarcador(p) {          // devuelve {h, ambiguo}
  let h = p.h; const mk = p.marcador || '';
  if (/pm|tarde|noche/.test(mk)) { if (p.h < 12) h = p.h + 12; if (/noche/.test(mk) && p.h === 12) h = 0; return { h, ambiguo: false }; }
  if (/am|manana|madrugada/.test(mk)) { if (p.h === 12) h = 0; return { h, ambiguo: false }; }
  return { h, ambiguo: p.h >= 1 && p.h <= 11 };
}
function proximaOcurrencia(p, base = new Date()) {       // el próximo momento futuro con esa hora del reloj
  const { h, ambiguo } = horaConMarcador(p), cands = ambiguo ? [h, h + 12] : [h];
  let mejor = null;
  for (const hh of cands) for (let dd = 0; dd < 2; dd++) {
    const d = new Date(base); d.setDate(d.getDate() + dd); d.setHours(hh % 24, p.m, 0, 0);
    if (d > new Date(base.getTime() + 20000) && (!mejor || d < mejor)) mejor = d;
  }
  return mejor;
}
function horaDeEvento(p) {                                // para citas con fecha: «a las 3» = tarde, «a las 8» = mañana
  const { h, ambiguo } = horaConMarcador(p);
  return ambiguo && p.h <= 6 ? p.h + 12 : h;
}
function parseFecha(t0, base = new Date()) {
  let t = norm(t0).replace(/de la manana|en la manana/g, ' ');
  const d = new Date(base); d.setHours(0, 0, 0, 0);
  let m;
  if (/pasado manana/.test(t)) { d.setDate(d.getDate() + 2); return { fecha: iso(d), frase: 'pasado manana' }; }
  if (/\bmanana\b/.test(t)) { d.setDate(d.getDate() + 1); return { fecha: iso(d), frase: 'manana' }; }
  if (/\bhoy\b/.test(t)) return { fecha: iso(d), frase: 'hoy' };
  if ((m = new RegExp('\\b(?:el |este |proximo )?(' + DIAS.join('|') + ')\\b').exec(t))) {
    let falta = (DIAS.indexOf(m[1]) - d.getDay() + 7) % 7; if (falta === 0) falta = 7;
    d.setDate(d.getDate() + falta); return { fecha: iso(d), frase: m[0] };
  }
  if ((m = new RegExp('\\b(\\d{1,2}) de (' + MESES.join('|') + ')\\b').exec(t))) {
    d.setMonth(MESES.indexOf(m[2]), +m[1]); if (d < new Date(base.getFullYear(), base.getMonth(), base.getDate())) d.setFullYear(d.getFullYear() + 1);
    return { fecha: iso(d), frase: m[0] };
  }
  return null;
}
function textoHora(d) {
  const h = d.getHours(), m = d.getMinutes(), h12 = h % 12 || 12;
  const parte = h < 12 ? 'de la mañana' : h < 19 ? 'de la tarde' : 'de la noche';
  return `${h12}:${dos(m)} ${parte}`;
}
const bonitaFecha = (f) => {
  const hoy = iso(new Date()), man = iso(new Date(Date.now() + 864e5));
  if (f === hoy) return 'hoy'; if (f === man) return 'mañana';
  const d = new Date(f + 'T12:00:00'); return `${DIAS[d.getDay()]} ${d.getDate()} de ${MESES[d.getMonth()]}`;
};

/* ---------- avisos: sonido, vibración, notificación (el reloj la repite) y voz ---------- */
let registro = null;
function beep() {
  try {
    const a = new (window.AudioContext || window.webkitAudioContext)(); let t = a.currentTime;
    for (let i = 0; i < 4; i++) { const o = a.createOscillator(), g = a.createGain(); o.frequency.value = 880; g.gain.value = 0.25; o.connect(g); g.connect(a.destination); o.start(t); o.stop(t + 0.25); t += 0.4; }
  } catch (e) { /* sin audio */ }
}
function notificar(titulo, cuerpo) {
  try {
    if ('Notification' in window && Notification.permission === 'granted') {
      const op = { body: cuerpo, vibrate: [300, 150, 300, 150, 600], tag: 'jarvis-' + Date.now(), requireInteraction: true, icon: 'icon-192.png' };
      if (registro) registro.showNotification(titulo, op); else new Notification(titulo, op);
    }
  } catch (e) { /* no pasa nada */ }
}
function disparar(a) {
  a.hecho = true;
  const txt = a.tipo === 'temporizador' ? `Terminó tu temporizador${a.msg && a.msg !== 'Temporizador' ? ': ' + a.msg : ''}.` : a.tipo === 'aviso' ? a.msg : `Es la hora: ${a.msg || 'tu alarma'}.`;
  beep(); if (navigator.vibrate) navigator.vibrate([300, 150, 300, 150, 600]);
  notificar('Jarvis', txt); decir(txt, true); guardar(); pintarAlarmas();
}
function tick() {
  const ahora = Date.now(); let cambio = false;
  for (const a of alarmas) if (!a.hecho && a.cuando <= ahora) {
    if (ahora - a.cuando > 15 * 60 * 1000) { a.hecho = true; cambio = true; decirSoloChat(`Se pasó esto mientras no estaba abierto: ${a.msg || a.tipo}.`); continue; }
    disparar(a); cambio = true;
  }
  if (cambio) guardar();
  $('reloj').textContent = new Date().toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' }) + ' · ' + bonitaFecha(iso(new Date()));
  if ($('v-alarmas').classList.contains('act')) { pintarAlarmas(); pintarCrono(); }
}

/* ---------- alarmas y temporizadores ---------- */
function ponerAlarma(cuando, msg, tipo = 'alarma', extra = {}) {
  const a = { id: Date.now() + Math.random(), tipo, cuando: cuando.getTime ? cuando.getTime() : cuando, msg: msg || (tipo === 'temporizador' ? 'Temporizador' : 'Alarma'), hecho: false, ...extra };
  alarmas.push(a); alarmas = alarmas.slice(-60); guardar(); pintarAlarmas(); return a;
}
const intentAlarma = (h, m, msg) => `intent:#Intent;action=android.intent.action.SET_ALARM;i.android.intent.extra.alarm.HOUR=${h};i.android.intent.extra.alarm.MINUTES=${m};S.android.intent.extra.alarm.MESSAGE=${encodeURIComponent(msg || 'Jarvis')};B.android.intent.extra.alarm.SKIP_UI=true;end`;
const intentTemporizador = (seg, msg) => `intent:#Intent;action=android.intent.action.SET_TIMER;i.android.intent.extra.alarm.LENGTH=${seg};S.android.intent.extra.alarm.MESSAGE=${encodeURIComponent(msg || 'Jarvis')};B.android.intent.extra.alarm.SKIP_UI=true;end`;
const intentCalendario = (titulo, ms) => `intent:#Intent;action=android.intent.action.INSERT;type=vnd.android.cursor.dir/event;S.title=${encodeURIComponent(titulo)};l.beginTime=${ms};l.endTime=${ms + 3600000};end`;

function textoRestante(ms) {
  let s = Math.max(0, Math.round(ms / 1000)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); s %= 60;
  return h ? `${h} h ${m} min` : m ? `${m} min ${s} s` : `${s} s`;
}
function pintarAlarmas() {
  const caja = $('lista-alarmas'); const act = alarmas.filter((a) => !a.hecho).sort((a, b) => a.cuando - b.cuando);
  if (!act.length) { caja.innerHTML = '<div class="pequeno">No hay alarmas ni temporizadores activos.</div>'; }
  else caja.innerHTML = act.map((a) => {
    const d = new Date(a.cuando);
    const cuando = a.tipo === 'temporizador' ? 'faltan ' + textoRestante(a.cuando - Date.now()) : `${bonitaFecha(iso(d))} ${textoHora(d)} (en ${textoRestante(a.cuando - Date.now())})`;
    const tel = esAndroid && a.tipo !== 'aviso' ? `<button data-tel="${a.id}">Al reloj del teléfono</button>` : '';
    return `<div class="fila"><div>${a.tipo === 'temporizador' ? '⏱' : a.tipo === 'aviso' ? '🔔' : '⏰'} ${esc(a.msg)}<small>${cuando}</small></div><div style="display:flex;gap:6px">${tel}<button data-quitar="${a.id}">✕</button></div></div>`;
  }).join('');
  $('aviso-alarmas').textContent = 'Los avisos de esta página suenan mientras Jarvis esté abierto (usa «Mantener la pantalla encendida» en Ajustes). Para que suenen aunque la cierres, usa «Al reloj del teléfono».';
}
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
$('lista-alarmas').addEventListener('click', (e) => {
  const q = e.target.dataset.quitar, t = e.target.dataset.tel;
  if (q) { alarmas = alarmas.filter((a) => String(a.id) !== q); guardar(); pintarAlarmas(); }
  if (t) {
    const a = alarmas.find((x) => String(x.id) === t); if (!a) return;
    if (a.tipo === 'temporizador') location.href = intentTemporizador(Math.max(1, Math.round((a.cuando - Date.now()) / 1000)), a.msg);
    else { const d = new Date(a.cuando); location.href = intentAlarma(d.getHours(), d.getMinutes(), a.msg); }
  }
});

/* cronómetro */
let cr = { corriendo: false, t0: 0, acum: 0 };
function pintarCrono() { const ms = cr.acum + (cr.corriendo ? Date.now() - cr.t0 : 0), s = ms / 1000; $('crono').textContent = `${dos(Math.floor(s / 60))}:${dos(Math.floor(s % 60))}.${Math.floor((s * 10) % 10)}`; }
function cronometro(accion) {
  if (accion === 'iniciar' && !cr.corriendo) { cr.corriendo = true; cr.t0 = Date.now(); }
  else if (accion === 'parar' && cr.corriendo) { cr.acum += Date.now() - cr.t0; cr.corriendo = false; }
  else if (accion === 'reiniciar') cr = { corriendo: false, t0: 0, acum: 0 };
  $('cr-ini').textContent = cr.corriendo ? 'Parar' : 'Iniciar'; pintarCrono();
}
$('cr-ini').onclick = () => cronometro(cr.corriendo ? 'parar' : 'iniciar');
$('cr-reset').onclick = () => cronometro('reiniciar');
setInterval(() => { if (cr.corriendo && $('v-alarmas').classList.contains('act')) pintarCrono(); }, 100);
$('al-poner').onclick = () => { const v = $('al-hora').value; if (!v) return; const [h, m] = v.split(':').map(Number); const c = proximaOcurrencia({ h, m, marcador: 'x24' }); ponerAlarma(c, 'Alarma'); };
$('te-poner').onclick = () => { const n = parseInt($('te-min').value, 10); if (n > 0) ponerAlarma(Date.now() + n * 60000, 'Temporizador', 'temporizador'); };

/* ---------- agenda ---------- */
function agregarAgenda(titulo, fecha, hora) {
  const ev = { id: Date.now() + Math.random(), titulo: titulo.trim().slice(0, 120), fecha, hora: hora || '', hecho: false };
  agenda.push(ev);
  if (hora) {                                                       // avisos: 10 minutos antes y a la hora
    const cuando = new Date(`${fecha}T${hora}:00`).getTime();
    if (cuando - 600000 > Date.now()) ponerAlarma(cuando - 600000, `En 10 minutos: ${ev.titulo}`, 'aviso', { ev: ev.id });
    if (cuando > Date.now()) ponerAlarma(cuando, `Ahora: ${ev.titulo}`, 'aviso', { ev: ev.id });
  }
  guardar(); pintarAgenda(); return ev;
}
function filtrarAgenda(per) {
  const hoy = iso(new Date()), man = iso(new Date(Date.now() + 864e5)), sem = iso(new Date(Date.now() + 7 * 864e5));
  let l = agenda.filter((e) => !e.hecho);
  if (per === 'hoy') l = l.filter((e) => e.fecha === hoy);
  else if (per === 'manana') l = l.filter((e) => e.fecha === man);
  else if (per === 'semana') l = l.filter((e) => e.fecha >= hoy && e.fecha <= sem);
  return l.sort((a, b) => (a.fecha + (a.hora || '99:99')).localeCompare(b.fecha + (b.hora || '99:99')));
}
function resumenAgenda(per) {
  const l = filtrarAgenda(per);
  if (!l.length) return per === 'hoy' ? 'No tienes nada pendiente hoy.' : 'No tienes nada pendiente en ese periodo.';
  return `Tienes ${l.length}: ` + l.slice(0, 8).map((e) => `${e.titulo} (${bonitaFecha(e.fecha)}${e.hora ? ' a las ' + e.hora : ''})`).join('; ') + '.';
}
function pintarAgenda() {
  const l = filtrarAgenda('todo');
  $('lista-agenda').innerHTML = l.length ? l.map((e) => `<div class="fila"><div>${esc(e.titulo)}<small>${bonitaFecha(e.fecha)}${e.hora ? ' · ' + e.hora : ''}</small></div><div style="display:flex;gap:6px">${esAndroid && e.hora ? `<button data-cal="${e.id}" title="Al calendario del teléfono">📅</button>` : ''}<button data-ok="${e.id}">✓</button><button data-del="${e.id}">✕</button></div></div>`).join('') : '<div class="pequeno">Tu agenda está vacía.</div>';
}
$('lista-agenda').addEventListener('click', (e) => {
  const d = e.target.dataset; const ev = (id) => agenda.find((x) => String(x.id) === id);
  if (d.ok) { const x = ev(d.ok); if (x) x.hecho = true; alarmas = alarmas.filter((a) => String(a.ev) !== d.ok); }
  if (d.del) { agenda = agenda.filter((x) => String(x.id) !== d.del); alarmas = alarmas.filter((a) => String(a.ev) !== d.del); }
  if (d.cal) { const x = ev(d.cal); if (x) location.href = intentCalendario(x.titulo, new Date(`${x.fecha}T${x.hora}:00`).getTime()); }
  guardar(); pintarAgenda(); pintarAlarmas();
});
$('ag-guardar').onclick = () => {
  const t = $('ag-titulo').value.trim(); if (!t) return;
  agregarAgenda(t, $('ag-fecha').value || iso(new Date()), $('ag-hora').value); $('ag-titulo').value = '';
};

/* ---------- órdenes que entiende sin internet ---------- */
const RX_HORA = /\b(?:a|para|desde)\s+(?:las?|la)\s+(?:\d{1,2}|una)(?:[:.h]\d{2})?(?:\s+y\s+(?:media|cuarto|\d{1,2})|\s+menos\s+cuarto)?(?:\s*(?:a\.?\s?m\.?|p\.?\s?m\.?|de la ma[ñn]ana|de la tarde|de la noche|de la madrugada|en la ma[ñn]ana|en la tarde|en la noche)\b\.?)?/gi;
const RX_HORA2 = /\b\d{1,2}[:.]\d{2}\b(?:\s*(?:a\.?\s?m\.?|p\.?\s?m\.?))?/gi;
const RX_FECHA = new RegExp('\\b(?:pasado ma[ñn]ana|ma[ñn]ana|hoy|(?:el |este |pr[oó]ximo )?(?:domingo|lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado)|\\d{1,2} de (?:' + MESES.join('|') + '))\\b', 'gi');
function tituloSinFechaHora(orig) {
  return orig.replace(RX_HORA, ' ').replace(RX_HORA2, ' ').replace(/\b(?:mediod[ií]a|medianoche)\b/gi, ' ').replace(RX_FECHA, ' ')
    .replace(/\b(?:el|la|para|en|de|a)\s*$/i, ' ').replace(/^\s*(?:que|de|para)\s+/i, '').replace(/\s{2,}/g, ' ').replace(/[\s,.;:]+$/, '').trim();
}
function comandoLocal(texto) {
  const t = norm(texto).replace(/[¿?¡!,]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t) return null;
  if (/\b(que hora es|dime la hora|la hora)\b/.test(t) && t.split(' ').length < 8) return `Son las ${textoHora(new Date())}.`;
  if (/\b(que dia es|que fecha es|fecha de hoy|a cuanto estamos)\b/.test(t)) { const d = new Date(); return `Hoy es ${DIAS[d.getDay()]} ${d.getDate()} de ${MESES[d.getMonth()]}.`; }
  if (/\bcronometro\b/.test(t)) {
    if (/(inicia|empieza|arranca|pon|comienza)/.test(t)) { cronometro('iniciar'); return 'Cronómetro en marcha.'; }
    if (/(para|deten|detiene|pausa|termina)/.test(t)) { cronometro('parar'); return `Cronómetro detenido en ${$('crono').textContent}.`; }
    if (/(reinicia|resetea|borra|a cero)/.test(t)) { cronometro('reiniciar'); return 'Cronómetro en cero.'; }
  }
  if (/(cancela|quita|borra|elimina|apaga) (todas )?(las )?(alarmas?|temporizadores?)/.test(t)) {
    const n = alarmas.filter((a) => !a.hecho && a.tipo !== 'aviso').length; alarmas = alarmas.filter((a) => a.hecho || a.tipo === 'aviso'); guardar(); pintarAlarmas();
    return n ? `Listo, cancelé ${n}.` : 'No había alarmas ni temporizadores activos.';
  }
  if (/\b(temporizador|cuenta regresiva|avisame en|avisame dentro de|dentro de)\b/.test(t) && !/\bagenda\b/.test(t)) {
    const seg = parseDuracion(t);
    if (seg) { ponerAlarma(Date.now() + seg * 1000, 'Temporizador', 'temporizador'); return `Temporizador de ${textoRestante(seg * 1000)} en marcha.`; }
  }
  if (/\b(alarma|despiertame|despierta me|levantame)\b/.test(t)) {
    const p = parseHora(t);
    if (p) { const c = proximaOcurrencia(p); if (c) { ponerAlarma(c, 'Alarma'); return `Alarma puesta para ${bonitaFecha(iso(c))} a las ${textoHora(c)}.`; } }
    const seg = parseDuracion(t); if (seg) { ponerAlarma(Date.now() + seg * 1000, 'Alarma'); return `Te aviso en ${textoRestante(seg * 1000)}.`; }
    return '¿A qué hora la quieres? Dime, por ejemplo, «alarma a las 6:30 de la mañana».';
  }
  let m;
  if ((m = /^(?:ya )?(?:hice|termine|complete|acabe|marca(?: como)? hech[oa]|hecho)\s+(.+)$/.exec(t))) {
    const q = m[1].replace(/^(la |el |lo de |de )/, ''); const ev = agenda.find((e) => !e.hecho && norm(e.titulo).includes(q));
    if (ev) { ev.hecho = true; alarmas = alarmas.filter((a) => a.ev !== ev.id); guardar(); pintarAgenda(); pintarAlarmas(); return `Marcado como hecho: ${ev.titulo}.`; }
    return 'No encontré esa tarea en tu agenda.';
  }
  if ((m = /^(?:borra|quita|elimina)\s+(?:de la agenda\s+)?(.+?)(?: de la agenda)?$/.exec(t)) && /agenda/.test(t)) {
    const q = m[1]; const ev = agenda.find((e) => norm(e.titulo).includes(q.replace(/^(la |el )/, '')));
    if (ev) { agenda = agenda.filter((e) => e !== ev); alarmas = alarmas.filter((a) => a.ev !== ev.id); guardar(); pintarAgenda(); pintarAlarmas(); return `Quité de la agenda: ${ev.titulo}.`; }
    return 'No encontré eso en tu agenda.';
  }
  if (/\b(mi agenda|que tengo|que pendientes|que me falta|mis tareas)\b/.test(t)) return resumenAgenda(/manana/.test(t) ? 'manana' : /semana/.test(t) ? 'semana' : /todo|todas/.test(t) ? 'todo' : 'hoy');
  if ((m = /^(?:anota|apunta|agrega|agrendame|recuerdame|pon en la agenda|agenda|programa)\s+(.+)$/.exec(t))) {
    const f = parseFecha(t), p = parseHora(t);
    let tit = tituloSinFechaHora(texto.trim().replace(/^\s*(?:anota|apunta|agrega|agr[eé]ndame|recu[eé]rdame|pon en la agenda|agenda|programa)\b[:\s]*/i, ''));
    if (!tit) return '¿Qué quieres que anote?';
    tit = tit.charAt(0).toUpperCase() + tit.slice(1);
    const fecha = f ? f.fecha : iso(new Date());
    let hora = '';
    if (p) { const hh = f ? horaDeEvento(p) : (() => { const c = proximaOcurrencia(p); return c ? c.getHours() : horaConMarcador(p).h; })(); hora = `${dos(hh % 24)}:${dos(p.m)}`; }
    agregarAgenda(tit, fecha, hora);
    return `Anotado: ${tit}, ${bonitaFecha(fecha)}${hora ? ' a las ' + hora : ''}.`;
  }
  if (/^(ayuda|que puedes hacer|que sabes hacer)$/.test(t)) return 'Sin internet puedo decirte la hora y la fecha, poner alarmas y temporizadores, usar el cronómetro y llevar tu agenda. Con internet también converso de cualquier tema.';
  return null;
}

/* ---------- Gemini (con internet) ---------- */
async function elegirModelo(clave) {
  const c = L.get('jv_modelo', null);
  if (c && Date.now() - c.t < 3 * 864e5 && c.clave === clave.slice(-6)) return c.nombre;
  try {
    const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', { headers: { 'x-goog-api-key': clave } });
    const j = await r.json();
    const ok = (j.models || []).filter((m) => (m.supportedGenerationMethods || []).includes('generateContent') && /flash/.test(m.name) && !/lite|image|tts|live|audio|thinking|exp|robotics|embedding/.test(m.name));
    const ver = (n) => parseFloat((/gemini-(\d+(?:\.\d+)?)/.exec(n) || [0, 0])[1]);
    ok.sort((a, b) => ver(b.name) - ver(a.name));
    if (ok.length) { const nombre = ok[0].name.replace('models/', ''); L.set('jv_modelo', { nombre, t: Date.now(), clave: clave.slice(-6) }); return nombre; }
  } catch (e) { /* se usa el valor por omisión */ }
  return 'gemini-flash-latest';
}
function sistema() {
  const d = new Date();
  return `Eres Jarvis, el asistente personal de ${NOMBRE()}, en su celular. Habla español natural y cercano, trátalo de tú, respuestas cortas (máximo 3 frases, para leerse en voz alta, sin markdown ni emojis) salvo que pida algo largo. Puedes conversar de cualquier tema, incluso personales: escucha con empatía y aconseja con honestidad. Si no sabes algo, dilo. Hoy es ${DIAS[d.getDay()]} ${iso(d)} y son las ${dos(d.getHours())}:${dos(d.getMinutes())}. Agenda del usuario: ${filtrarAgenda('semana').slice(0, 8).map((e) => `${e.titulo} ${e.fecha} ${e.hora}`).join('; ') || 'vacía'}. `
    + 'Responde SOLO JSON: {"respuesta":"texto","accion":null o {"tipo":"alarma","hora":"HH:MM","mensaje":""} o {"tipo":"temporizador","segundos":N,"mensaje":""} o {"tipo":"agenda_agregar","titulo":"","fecha":"AAAA-MM-DD","hora":"HH:MM o vacío"}}. Usa "accion" solo si el usuario pide poner una alarma, un temporizador o anotar algo.';
}
async function preguntarGemini(texto) {
  const clave = L.get('jv_clave', '');
  if (!clave) return { respuesta: 'Para conversar necesito tu clave de Gemini: ponla en Ajustes. Mientras tanto puedo decirte la hora, poner alarmas y temporizadores y llevar tu agenda.', accion: null };
  const modelo = await elegirModelo(clave);
  const hist = chat.slice(-10).map((m) => ({ role: m.de === 'yo' ? 'user' : 'model', parts: [{ text: m.texto }] }));
  hist.push({ role: 'user', parts: [{ text: texto }] });
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modelo}:generateContent`, {
    method: 'POST', headers: { 'x-goog-api-key': clave, 'Content-Type': 'application/json' },
    body: JSON.stringify({ system_instruction: { parts: [{ text: sistema() }] }, contents: hist, generationConfig: { responseMimeType: 'application/json', maxOutputTokens: 700 } }),
  });
  if (!r.ok) { if (r.status === 400 || r.status === 403) return { respuesta: 'Gemini no aceptó la clave. Revísala en Ajustes.', accion: null }; throw new Error('http ' + r.status); }
  const j = await r.json();
  const crudo = ((j.candidates || [])[0] || {}).content?.parts?.map((p) => p.text || '').join('') || '';
  try { const o = JSON.parse(crudo.replace(/^```json|```$/g, '').trim()); return { respuesta: String(o.respuesta || '').trim() || 'Listo.', accion: o.accion || null }; }
  catch (e) { return { respuesta: crudo.trim() || 'No te entendí bien, ¿me lo repites?', accion: null }; }
}
function ejecutarAccion(a) {
  if (!a || !a.tipo) return;
  if (a.tipo === 'alarma' && /^\d{1,2}:\d{2}$/.test(a.hora || '')) { const [h, m] = a.hora.split(':').map(Number); const c = proximaOcurrencia({ h, m, marcador: 'x24' }); if (c) ponerAlarma(c, a.mensaje || 'Alarma'); }
  else if (a.tipo === 'temporizador' && +a.segundos > 0) ponerAlarma(Date.now() + a.segundos * 1000, a.mensaje || 'Temporizador', 'temporizador');
  else if (a.tipo === 'agenda_agregar' && a.titulo) agregarAgenda(a.titulo, /^\d{4}-\d{2}-\d{2}$/.test(a.fecha || '') ? a.fecha : iso(new Date()), /^\d{2}:\d{2}$/.test(a.hora || '') ? a.hora : '');
}

/* ---------- chat, voz y esfera ---------- */
let fase = 'reposo';
function setFase(f) { fase = f; $('estado').textContent = { reposo: 'en espera', escuchando: 'escuchando', pensando: 'pensando', hablando: 'hablando' }[f]; }
function pintarMsg(de, texto) {
  const d = document.createElement('div'); d.className = 'msg ' + (de === 'yo' ? 'yo' : 'jv'); d.textContent = texto; $('chat').appendChild(d);
  $('v-chat').scrollTop = $('v-chat').scrollHeight;
}
function decirSoloChat(t) { chat.push({ de: 'jv', texto: t }); pintarMsg('jv', t); guardar(); }
let voces = [];
function cargarVoces() { try { voces = speechSynthesis.getVoices(); } catch (e) { voces = []; } }
if ('speechSynthesis' in window) { cargarVoces(); speechSynthesis.onvoiceschanged = cargarVoces; }
function decir(texto, tambienChat) {
  if (tambienChat) decirSoloChat(texto);
  if (L.get('jv_voz', 1) === 0 || !('speechSynthesis' in window)) return;
  try {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(texto.replace(/[*_#`]/g, ''));
    const v = voces.find((x) => /^es[-_](MX|US|419|HN|CO)/i.test(x.lang)) || voces.find((x) => /^es/i.test(x.lang));
    if (v) u.voice = v; u.lang = v ? v.lang : 'es-MX'; u.rate = 1.05;
    u.onstart = () => setFase('hablando'); u.onend = u.onerror = () => setFase('reposo');
    speechSynthesis.speak(u);
  } catch (e) { setFase('reposo'); }
}
async function procesar(texto) {
  texto = texto.trim(); if (!texto) return;
  chat.push({ de: 'yo', texto }); pintarMsg('yo', texto);
  let local = null; try { local = comandoLocal(texto); } catch (e) { local = null; }
  if (local) { decirSoloChat(local); decir(local); return; }
  setFase('pensando');
  try {
    if (!navigator.onLine) throw new Error('offline');
    const r = await preguntarGemini(texto); ejecutarAccion(r.accion); decirSoloChat(r.respuesta); decir(r.respuesta);
  } catch (e) {
    setFase('reposo');
    const m = navigator.onLine ? 'Algo falló al hablar con Gemini. Inténtalo otra vez en un momento.' : 'Estoy sin internet, así que solo puedo la hora, alarmas, temporizadores, cronómetro y agenda. Para conversar necesito conexión.';
    decirSoloChat(m); decir(m);
  }
}
$('entrada').addEventListener('keydown', (e) => { if (e.key === 'Enter') { const t = $('entrada').value; $('entrada').value = ''; procesar(t); } });

const SR = window.SpeechRecognition || window.webkitSpeechRecognition; let rec = null, escuchando = false;
$('mic').onclick = () => {
  if (!SR) { decirSoloChat('Este navegador no tiene reconocimiento de voz. Usa Chrome en Android o escríbeme.'); return; }
  if (escuchando) { try { rec.stop(); } catch (e) { /* ya parado */ } return; }
  try { speechSynthesis.cancel(); } catch (e) { /* sin voz */ }
  rec = new SR(); rec.lang = 'es-419'; rec.interimResults = true; rec.maxAlternatives = 1;
  let final = '';
  rec.onstart = () => { escuchando = true; $('mic').classList.add('esc'); setFase('escuchando'); };
  rec.onresult = (e) => { let parcial = ''; for (const r of e.results) { if (r.isFinal) final += r[0].transcript; else parcial += r[0].transcript; } $('entrada').value = final + parcial; };
  rec.onerror = (e) => { if (e.error === 'not-allowed') decirSoloChat('No tengo permiso para el micrófono. Actívalo en los permisos del sitio.'); };
  rec.onend = () => { escuchando = false; $('mic').classList.remove('esc'); if (fase === 'escuchando') setFase('reposo'); const t = (final || $('entrada').value).trim(); $('entrada').value = ''; if (t) procesar(t); };
  rec.start();
};

/* esfera de puntos */
const PUNTOS = (() => { const n = 900, a = [], oro = Math.PI * (3 - Math.sqrt(5)); for (let i = 0; i < n; i++) { const y = 1 - 2 * (i + 0.5) / n, r = Math.sqrt(1 - y * y), th = oro * i; a.push({ x: Math.cos(th) * r, y, z: Math.sin(th) * r, f: Math.random() * 6.283, v: 0.6 + Math.random() * 0.9 }); } return a; })();
let energia = 0, rot = 0, tPrev = 0;
function dibujarEsfera(t) {
  requestAnimationFrame(dibujarEsfera);
  if (document.hidden) return;
  const cv = $('esfera'), dpr = Math.min(window.devicePixelRatio || 1, 2), w = cv.clientWidth, h = cv.clientHeight;
  if (!w) return;
  if (cv.width !== Math.round(w * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
  const c = cv.getContext('2d'); c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, w, h);
  const dt = Math.min(0.1, (t - tPrev) / 1000 || 0.016); tPrev = t;
  const cx = w / 2, cy = h / 2, R = Math.min(w, h) / 2 * 0.76;
  let obj = 0.04;
  if (fase === 'hablando') obj = 0.42 + 0.58 * Math.abs(0.6 * Math.sin(t / 130) * Math.sin(t / 340 + 1) + 0.4 * Math.sin(t / 83 + 2));
  else if (fase === 'escuchando') obj = 0.35 + 0.3 * Math.abs(Math.sin(t / 220));
  else if (fase === 'pensando') obj = 0.22;
  energia += (obj - energia) * Math.min(1, dt * 11); const e = energia;
  rot += dt * (fase === 'pensando' ? 0.9 : fase === 'hablando' ? 0.5 + e * 0.5 : 0.22);
  const cy1 = Math.cos(rot), sy1 = Math.sin(rot), cx1 = Math.cos(0.32), sx1 = Math.sin(0.32);
  c.globalCompositeOperation = 'lighter';
  const g = c.createRadialGradient(cx, cy, R * 0.92, cx, cy, R * 1.3);
  g.addColorStop(0, 'rgba(53,224,255,0)'); g.addColorStop(0.32, `rgba(53,224,255,${0.28 + e * 0.35})`); g.addColorStop(0.6, `rgba(80,190,255,${0.12 + e * 0.15})`); g.addColorStop(1, 'rgba(80,190,255,0)');
  c.fillStyle = g; c.beginPath(); c.arc(cx, cy, R * 1.3, 0, 7); c.fill();
  c.beginPath();
  for (let i = 0; i <= 90; i++) { const a = i / 90 * Math.PI * 2, r = R * (1.09 + 0.015 * Math.sin(a * 3 + t / 900) + e * (0.04 * Math.sin(a * 5 - t / 160) + 0.025 * Math.sin(a * 8 + t / 110))); const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r; if (i) c.lineTo(x, y); else c.moveTo(x, y); }
  c.closePath(); c.lineWidth = 2.2 + e * 4; c.strokeStyle = `rgba(53,224,255,${0.55 + e * 0.35})`; c.shadowColor = '#35e0ff'; c.shadowBlur = 14 + e * 18; c.stroke(); c.shadowBlur = 0;
  const capas = [[], [], [], []];
  for (const p of PUNTOS) {
    const x1 = p.x * cy1 + p.z * sy1, z1 = -p.x * sy1 + p.z * cy1, y2 = p.y * cx1 - z1 * sx1, z2 = p.y * sx1 + z1 * cx1;
    const d = 1 + e * (0.09 * Math.sin(t * 0.0075 * p.v + p.f) + 0.05 * Math.sin(t * 0.017 + p.f * 3)) + 0.012 * Math.sin(t / 700 + p.f), k = 1 + z2 * 0.1;
    capas[Math.min(3, (((z2 + 1) / 2) * 4) | 0)].push(cx + x1 * R * d * k, cy + y2 * R * d * k);
  }
  for (let i = 0; i < 4; i++) {
    const tam = 0.7 + i * 0.5 + e * 0.35; c.fillStyle = `rgba(${i > 1 ? '53,224,255' : '80,190,255'},${Math.min(1, 0.2 + i * 0.22 + e * 0.15)})`;
    c.beginPath(); const arr = capas[i]; for (let k = 0; k < arr.length; k += 2) { c.moveTo(arr[k] + tam, arr[k + 1]); c.arc(arr[k], arr[k + 1], tam, 0, 7); } c.fill();
  }
  c.globalCompositeOperation = 'source-over';
}

/* ---------- pestañas, ajustes y arranque ---------- */
document.querySelectorAll('nav button').forEach((b) => (b.onclick = () => {
  document.querySelectorAll('nav button').forEach((x) => x.classList.toggle('act', x === b));
  document.querySelectorAll('.vista').forEach((v) => v.classList.toggle('act', v.id === 'v-' + b.dataset.v));
  if (b.dataset.v === 'agenda') pintarAgenda(); if (b.dataset.v === 'alarmas') { pintarAlarmas(); pintarCrono(); }
}));
$('aj-clave').value = L.get('jv_clave', ''); $('aj-nombre').value = L.get('jv_nombre', ''); $('aj-voz').value = String(L.get('jv_voz', 1));
$('aj-guardar').onclick = () => { L.set('jv_clave', $('aj-clave').value.trim()); L.set('jv_nombre', $('aj-nombre').value.trim()); L.set('jv_voz', Number($('aj-voz').value)); L.set('jv_modelo', null); $('aj-info').textContent = 'Guardado.'; };
$('aj-notif').onclick = async () => { try { const r = await Notification.requestPermission(); $('aj-info').textContent = r === 'granted' ? 'Listo: los avisos de Jarvis saldrán como notificaciones, y tu reloj las repetirá si activaste las de este sitio en Honor Health.' : 'No se dio el permiso. Puedes activarlo en los ajustes del navegador.'; } catch (e) { $('aj-info').textContent = 'Este navegador no permite avisos.'; } };
let luz = null;
async function pedirLuz() { try { luz = await navigator.wakeLock.request('screen'); return true; } catch (e) { return false; } }
$('aj-luz').onclick = async () => {
  if (luz) { try { await luz.release(); } catch (e) { /* ya */ } luz = null; $('aj-luz').textContent = 'Mantener la pantalla encendida: apagado'; return; }
  if (await pedirLuz()) $('aj-luz').textContent = 'Mantener la pantalla encendida: activado'; else $('aj-info').textContent = 'No se pudo mantener la pantalla encendida.';
};
document.addEventListener('visibilitychange', () => { if (!document.hidden) { tick(); if ($('aj-luz').textContent.includes('activado')) pedirLuz(); } });
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
  navigator.serviceWorker.register('sw.js').then((r) => { registro = r; }).catch(() => {});
}
chat.slice(-15).forEach((m) => pintarMsg(m.de, m.texto));
if (!chat.length) decirSoloChat(`Hola, ${NOMBRE()}. Soy Jarvis. Toca el micrófono o escríbeme. Sin internet puedo la hora, alarmas, temporizadores y tu agenda.`);
pintarAgenda(); pintarAlarmas(); setFase('reposo'); tick(); setInterval(tick, 1000); requestAnimationFrame(dibujarEsfera);
window.__jv = { comandoLocal, parseHora, parseDuracion, parseFecha, proximaOcurrencia, procesar, tick, get agenda() { return agenda; }, get alarmas() { return alarmas; }, get fase() { return fase; }, intentAlarma, intentTemporizador, intentCalendario };
