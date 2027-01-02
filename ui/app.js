/* Botanical Garden, the interface inside the plugin. The garden itself (garden.js) and most of what
 * is here come from the web version. The engine is not in this page: it runs in the plugin, which
 * sends a picture of the sound 30 times a second and receives what your fingers do. */
(function () {
'use strict';
const $ = id => document.getElementById(id), ALONE = !!window.INSTRUMENT;      // as an instrument, no sound comes in and the garden plays by itself
const E = { MAX_PLANTS: 8, PITCHES: [24, 19, 12, 7, 0, -5, -12, -17, -24], SCALES: [[0, 3, 5, 7, 10], [0, 2, 4, 7, 9], [0, 2, 3, 5, 7, 9, 10], [0, 2, 4, 6, 7, 9, 11], [0, 2, 5, 7, 9]] };
const NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const SCALES = ['minor pentatonic', 'major pentatonic', 'dorian', 'lydian', 'open'];
const VOICES = { 0: ['Piano', 'muted with felt'], 1: ['String', 'plucked harp'], 2: ['Kalimba', 'metal on wood'], 3: ['Flute', 'breath, long notes'], 5: ['Sine', 'one pure tone'], 6: ['Analog', '24 dB low-pass'], 7: ['Pad', 'analog, slow'], 8: ['Bowl', 'crystal, long ring'], 9: ['Claves', 'two wood sticks'], 10: ['Tingsha', 'small cymbals'], 11: ['Log drum', 'hollow and low'], 12: ['Rattle', 'seeds in a pod'], 4: ['Mixed', ''] };
const KINDS = [0, 1, 2, 3, 5, 6, 7, 8, 9, 10, 11, 12];
const TYPES = ['Vine', 'Bamboo', 'Dandelion', 'Water lily', 'Fern', 'Moss', 'Orchid'];
const MANNER = ['micro-loop', 'stutter', 'grains', 'freeze', 'tape', 'clicks', 'spectral'], OWN = 5;
const HABIT = ['Micro-loop. Winds around the same cutting.', 'Stutter. One joint for every repeat.', 'Grains. Scatters the cutting on the wind.', 'Freeze. Floats and holds the note.', 'Tape. Unrolls the cutting backwards, or stops it.', 'Clicks. Crackle a few milliseconds long.', 'Spectral. The partials of the cutting open one by one.'];
const PAGES = [['garden', 'Garden'], ['source', 'Source'], ['plants', 'Plants'], ['climate', 'Climate']];
const pct = v => Math.round(v * 100) + '', clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const el = (tag, props, ...kids) => { const n = document.createElement(tag); for (const k in props || {}) { if (k === 'class') n.className = props[k]; else if (k.startsWith('on')) n.addEventListener(k.slice(2), props[k]); else if (k in n && k !== 'role') n[k] = props[k]; else n.setAttribute(k, props[k]); } n.append(...kids.filter(k => k != null)); return n; };


/* ----- the plugin ----- */
const native = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.garden, send = m => { if (native) native.postMessage(m); };
const S = { seed: 338, auto: true, along: ALONE, sync: !ALONE, page: 'garden', night: false, trans: 0.16, mix: [0, 1, 2, 3], kinds: [0, 1, 2, 3, 4, 5, 6], own: [], p: { tempo: 76, root: 2, scale: 0, voice: 4, rain: 0.5, register: 0.45, light: 0.45, nature: 0.35, wander: 0.4, direct: 0.32, cutting: 0.4, growth: 0.4, wind: 0.4, stream: 1, cycle: 0.15, sway: 0.25, mist: 0.4, echo: 0.3, autumn: 0.12, volume: 0.8, swing: 0.2, mix: 0.5, mistLast: 0, input: 1 } };
const live = { plants: [], heads: [], sel: null, playing: false, clk: 1, level: 0, hostTempo: 0, touches: new Map() };
const garden = new Garden($('garden'));
const setP = (name, value) => { S.p[name] = value; send({ k: 'param', name, value }); };
const keep = () => send({ k: 'ui', values: { night: S.night, trans: S.trans } });
// Values that the host, a saved session or a new seed has changed.
function values(v) {
  let all = false; for (const k in v) { if (k === 'seed') S.seed = Math.round(v[k]); else if (k === 'auto' || k === 'along' || k === 'sync') S[k] = v[k] > 0.5; else if (k in S.p) { S.p[k] = ['root', 'scale', 'voice'].includes(k) ? Math.round(v[k]) : v[k]; } if (['seed', 'auto', 'along', 'root', 'scale', 'voice', 'register', 'mistLast'].includes(k)) all = true; }
  sliders.forEach(s => { if (s.pname in v && !s.classList.contains('drag')) s.paint(); }); if ('sync' in v) paintSync(); if (all) { paintTop(); paintSource(); paintKeys(); paintMist(); }
}
function paintSync() { if (ALONE) $('sync').setAttribute('aria-pressed', S.sync); $('host').textContent = S.sync ? (live.hostTempo ? `The host sets the tempo: ${Math.round(live.hostTempo)}.` : '') : 'The garden keeps its own tempo.'; }
// One picture: what has sounded since the last one.
function receive(s, v, ui) {
  if (ui) { if (typeof ui.night === 'boolean') S.night = ui.night; if (typeof ui.trans === 'number') S.trans = clamp(ui.trans, 0, 0.8); look(); $('s-trans').paint(); }
  if (v) values(v);
  garden.colSec = 1024 / (s.rate || 48000); garden.push(s.env); for (let i = 0; i < s.hits.length; i += 2) garden.hit(s.hits[i], s.hits[i + 1]);
  for (let i = 0; i < s.notes.length; i += 2) { const n = s.notes[i]; garden.note(NOTES[((n % 12) + 12) % 12] + (Math.floor(n / 12) - 1), s.notes[i + 1], n); }
  live.level = Math.max(live.level * 0.8, s.level); live.clk = s.clk; live.heads = s.heads; live.playing = s.playing; if (s.tempo !== live.hostTempo) { live.hostTempo = s.tempo; paintSync(); }
  if (s.mixed && s.mixed.join() !== S.mix.join()) { S.mix = s.mixed; paintSource(); }
  if (s.kinds && s.kinds.join() !== S.kinds.join()) { S.kinds = s.kinds; paintKinds(); }
  if (s.own && s.own.join() !== S.own.join()) { S.own = s.own; paintSource(); paintKeys(); }
  if (s.plants) { live.plants = s.plants; if (live.sel && !s.plants.some(e => e.id === live.sel)) live.sel = null; paintPlants(); }
}

/* ----- sliders ----- */
const sliders = [];
function slider(root, o) {                        // o: name, get, set, min, max, step, fmt, note
  const min = o.min || 0, max = o.max == null ? 1 : o.max, fmt = o.fmt || pct;
  root.classList.add('sl'); if (o.note) root.classList.add('note');
  Object.entries({ role: 'slider', tabindex: 0, 'aria-label': o.name, 'aria-valuemin': min, 'aria-valuemax': max }).forEach(([k, v]) => root.setAttribute(k, v));
  const val = el('output'), bar = el('i'); root.replaceChildren(el('span', {}, o.name), val, bar, o.note ? el('small', {}, o.note) : '');
  const paint = () => { const v = o.get(); bar.style.setProperty('--f', clamp((v - min) / (max - min), 0, 1)); val.textContent = fmt(v); root.setAttribute('aria-valuenow', v); root.setAttribute('aria-valuetext', fmt(v)); };
  const put = v => { if (o.step) v = Math.round(v / o.step) * o.step; o.set(clamp(v, min, max)); paint(); };
  let d = null;
  root.addEventListener('pointerdown', e => { root.setPointerCapture(e.pointerId); const b = bar.getBoundingClientRect(); d = { x: e.clientX, v: o.get(), w: b.width, id: e.pointerId, moved: false, left: b.left }; root.classList.add('drag'); });
  root.addEventListener('pointermove', e => { if (!d || d.id !== e.pointerId) return; if (Math.abs(e.clientX - d.x) > 3) d.moved = true; if (d.moved) put(d.v + (e.clientX - d.x) / d.w * (max - min)); });
  const end = e => { if (!d) return; if (!d.moved && e.type === 'pointerup') put(min + clamp((e.clientX - d.left) / d.w, 0, 1) * (max - min)); d = null; root.classList.remove('drag'); };
  root.addEventListener('pointerup', end); root.addEventListener('pointercancel', end);
  root.addEventListener('keydown', e => { const k = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key]; if (k) { e.preventDefault(); e.stopPropagation(); put(o.get() + k * (o.step || (max - min) / 50)); } });
  root.paint = paint; paint(); return root;
}
const clockName = v => ['1/8', '1/6', '1/4', '1/3', '3/8', '1/2', '2/3', '3/4', '1/1'][Math.round(v * 8)];
const cuttingName = v => Math.round(16 * Math.pow(42, clamp(v * 0.75 + 0.125, 0, 1))) + ' ms';
const PARAMS = {
  mix: { name: 'Dry / wet', fmt: v => (v < 0.005 ? 'dry' : v > 0.995 ? 'wet' : pct(v)), note: 'Dry is your sound, untouched. Wet is only what the plants make of it.' }, input: { name: 'Input', max: 4, fmt: v => v.toFixed(1) + '×' },
  tempo: { name: 'Tempo', min: 40, max: 160, step: 1, fmt: v => Math.round(v) + '' },
  rain: { name: 'Rain' }, cutting: { name: 'Cutting', fmt: cuttingName, note: 'How long a cutting the plants take from the stream.' },
  stream: { name: 'Stream', step: 0.125, fmt: clockName, note: 'The speed of time. Slow it down and pitch and resolution drop, while the echo gets longer.' },
  growth: { name: 'Growth', note: 'How fast the plants sprout, bloom and choose something new.' },
  cycle: { name: 'Cycle', note: 'What you hear flows back into the stream and can be drunk again.' },
  wind: { name: 'Wind', note: 'Slow waves mix the plants for you. Each one comes and goes in its own time.' },
  mist: { name: 'Mist', note: 'The space around you. More mist makes it larger and more blurred.' }, echo: { name: 'Echo', note: 'A dotted eighth that follows the stream and bounces from side to side.' },
  sway: { name: 'Sway', note: 'The pitch drifts, as on a worn tape.' }, autumn: { name: 'Autumn', note: 'The sound sheds its leaves: dropouts, skips and hiss.' }, volume: { name: 'Volume', note: ALONE ? 'Output level.' : 'How loud the garden is. Your dry sound is not affected.' },
  register: { name: 'Register', step: 0.5, fmt: v => ['low', 'middle', 'high'][Math.round(v * 2)] }, light: { name: 'Light' }, nature: { name: 'Nature' }, wander: { name: 'Wander' },
  direct: { name: 'Source level' }, swing: { name: 'Swing' },
};
function pSlider(name, root, noNote) { const c = Object.assign({}, PARAMS[name], { get: () => S.p[name], set: v => { if (name === 'mix') v = v < 0.02 ? 0 : v > 0.98 ? 1 : v; setP(name, v); if (name === 'tempo' || name === 'register') { paintMeta(); if (name === 'register') paintKeys(); } sliders.forEach(s => s !== root && s.pname === name && s.paint()); } }); if (noNote) delete c.note; root = slider(root || el('div'), c); root.pname = name; sliders.push(root); return root; }

/* ----- header ----- */
PAGES.forEach(([id, name], i) => $('tabs').append(el('button', { id: 't-' + id, onclick: () => go(id) }, el('b', {}, String(i + 1)), name)));
function go(id) { S.page = id; PAGES.forEach(([p]) => { $('p-' + p).hidden = p !== id; $('t-' + p).setAttribute('aria-current', p === id ? 'page' : 'false'); }); if (id === 'plants') paintPlants(); stage(); }
slider($('s-trans'), { name: 'Transparency', max: 0.8, get: () => S.trans, set: v => { S.trans = v; look(); keep(); }, fmt: v => Math.round(v * 100) + '%' });
[ALONE ? 'rain' : 'mix', 'stream', 'cutting', 'growth', 'cycle', 'mist'].forEach(n => $('macros').append(pSlider(n, null, true)));
$('auto').onclick = () => { S.auto = !S.auto; send({ k: 'param', name: 'auto', value: S.auto ? 1 : 0 }); paintTop(); };
const along = () => { S.along = !S.along; send({ k: 'param', name: 'along', value: S.along ? 1 : 0 }); paintTop(); paintSource(); };
if (ALONE) document.documentElement.classList.add('alone'), $('auto').before(el('button', { id: 'ens', class: 'b', onclick: along }, 'Ensemble'));
$('night').onclick = () => { S.night = !S.night; look(); keep(); };
$('seed').onclick = () => { garden.clear(); live.sel = null; send({ k: 'seed', seed: 1 + Math.floor(Math.random() * 9998) }); };
function paintTop() { if (ALONE) $('ens').setAttribute('aria-pressed', S.along); $('auto').setAttribute('aria-pressed', S.auto); $('meta').textContent = `Seed ${String(S.seed).padStart(4, '0')}`; }
const paintMeta = () => {};
function look() {
  const r = document.documentElement; r.classList.toggle('night', S.night); r.style.setProperty('--t', Math.round((1 - S.trans) * 100) + '%'); $('night').setAttribute('aria-pressed', S.night);
  const c = getComputedStyle(r), g = k => c.getPropertyValue(k).trim(); garden.setColors({ bg: g('--bg'), ink: g('--ink'), water: g('--water'), leaf: g('--leaf'), soil: g('--soil'), red: g('--hot'), yel: g('--yel'), vio: g('--vio') });
}

/* ----- the garden: tap, drag, hold ----- */
const cv = $('garden'), drags = new Map();
cv.addEventListener('pointerdown', async e => {
  if (S.page !== 'garden' || e.clientY < $('top').offsetHeight) return;
  cv.setPointerCapture(e.pointerId); const hit = garden.near(e.clientX, e.clientY, live.plants), r = garden.toStream(e.clientX, e.clientY);
  const d = { x: e.clientX, y: e.clientY, t: performance.now(), plant: hit && hit.id, moved: false, r, touch: false }; drags.set(e.pointerId, d);
  if (!hit && r.inside) d.timer = setTimeout(() => hand(e.pointerId, d), 230);
});
function hand(pid, d) { d.touch = true; live.touches.set(pid, d.r); send({ k: 'touch', tid: pid, on: true, u: d.r.u, v: d.r.w }); }
cv.addEventListener('pointermove', e => {
  const d = drags.get(e.pointerId); if (!d) return; d.r = garden.toStream(e.clientX, e.clientY); if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 8) d.moved = true;
  if (d.plant && d.moved) { const q = live.plants.find(x => x.id === d.plant); if (q) { q.u = d.r.u; q.v = d.r.v; send({ k: 'set', id: q.id, values: { u: q.u, v: q.v } }); } }
  else if (d.touch) { live.touches.set(e.pointerId, d.r); send({ k: 'touch', tid: e.pointerId, on: true, u: d.r.u, v: d.r.w }); }
  else if (d.moved && d.r.inside && !d.plant) { clearTimeout(d.timer); hand(e.pointerId, d); }
});
const up = async e => {
  const d = drags.get(e.pointerId); if (!d) return; drags.delete(e.pointerId); clearTimeout(d.timer);
  if (d.touch) { live.touches.delete(e.pointerId); send({ k: 'touch', tid: e.pointerId, on: false }); return; }
  if (e.type === 'pointercancel') return;
  if (d.plant) { if (d.moved) send({ k: 'capture', id: d.plant }); else { live.sel = live.sel === d.plant ? null : d.plant; paintPlants(); } return; }
  if (live.sel) { live.sel = null; paintPlants(); return; }
  if (live.plants.length >= E.MAX_PLANTS) return toast('There is room for eight plants. Dig one up first.');
  send({ k: 'add', u: d.r.u, v: d.r.v, type: null });
};
cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
document.addEventListener('gesturestart', e => e.preventDefault()); document.addEventListener('dblclick', e => e.preventDefault());

/* ----- plants ----- */
const kindBox = el('div', { class: 'kindbox' }), tableBox = el('div'); $('p-plants').append(tableBox, kindBox);
const setE = (e, values) => { Object.assign(e, values); send({ k: 'set', id: e.id, values }); };
const semiToV = s => (E.PITCHES.indexOf(s) + 0.5) / E.PITCHES.length;
function pitchBox(e) { const o = el('output', {}, semiText(e.semi)), mv = d => { const i = clamp(E.PITCHES.indexOf(e.semi) - d, 0, E.PITCHES.length - 1); e.semi = E.PITCHES[i]; setE(e, { v: semiToV(e.semi) }); o.textContent = semiText(e.semi); }; return el('div', { class: 'pm' }, el('button', { onclick: () => mv(-1), 'aria-label': 'Lower' }, '-'), o, el('button', { onclick: () => mv(1), 'aria-label': 'Higher' }, '+')); }
const semiText = s => (s > 0 ? '+' : '') + s;
function lenBox(e) { const o = el('output', {}, e.len16), mv = d => { setE(e, { len16: clamp(e.len16 + d, 2, 16) }); o.textContent = e.len16; paintPlants(true); }; return el('div', { class: 'pm' }, el('button', { onclick: () => mv(-1), 'aria-label': 'Shorter' }, '-'), o, el('button', { onclick: () => mv(1), 'aria-label': 'Longer' }, '+')); }
function steps(e) { const box = el('div', { class: 'steps' }); box.eid = e.id; for (let i = 0; i < 16; i++) box.append(el('button', { class: (e.pat[i] ? 'hit ' : '') + (i >= e.len16 ? 'off' : ''), 'aria-label': 'Step ' + (i + 1), 'aria-pressed': !!e.pat[i], onclick: ev => { e.pat[i] = e.pat[i] ? 0 : 1; ev.currentTarget.classList.toggle('hit'); setE(e, { pat: e.pat }); } })); return box; }
let busy = false, stale = false; addEventListener('pointerdown', e => { busy = !!e.target.closest('.sl, #insp, #p-plants'); }, true);
const release = () => setTimeout(() => { busy = false; if (stale) paintPlants(); }, 60); addEventListener('pointerup', release, true); addEventListener('pointercancel', release, true);
function paintPlants(force) {
  if (busy && !force) { stale = true; return; }  // never redraw under a finger, or the tap is lost
  stale = false;
  const box = $('insp'), e = live.plants.find(x => x.id === live.sel); const wasHidden = box.hidden; box.hidden = !e;
  if (e && S.page === 'garden') {
    const n = live.plants.indexOf(e) + 1, top = box.scrollTop;
    const sl = (name, k, max) => slider(el('div'), { name, max: max || 1, get: () => e[k], set: v => setE(e, { [k]: v }) });
    box.replaceChildren(
      el('header', {}, el('h2', {}, `${n} ${TYPES[e.type]}`), el('button', { class: 'b', onclick: () => { live.sel = null; paintPlants(true); } }, 'Close')),
      e.wait ? el('p', { class: 'wave' }, 'Waiting for the next sound in the stream') : el('div', { class: 'wave', 'aria-hidden': 'true' }, ...(e.wave || []).map(w => { const u = el('u'); u.style.height = clamp(Math.sqrt(w) * 130, 4, 100) + '%'; return u; })),
      el('div', { class: 'types' }, ...TYPES.map((t, i) => el('button', { class: i === e.type ? 'on' : '', 'aria-pressed': i === e.type, onclick: () => { setE(e, { type: i }); paintPlants(true); } }, t))), el('p', { class: 'habit' }, HABIT[e.type]),
      el('div', { class: 'lab' }, el('span', {}, 'Pitch'), pitchBox(e)), steps(e), el('div', { class: 'lab' }, el('span', {}, 'Steps in the cycle'), lenBox(e)),
      sl('Length', 'size'), sl('Chance', 'prob'), sl('Drinks anew', 'renew'), sl('Level', 'level'), sl('Pan', 'pan'),
      el('div', { class: 'btns' }, el('button', { class: 'b', onclick: () => send({ k: 'capture', id: e.id }) }, 'Drink again'), el('button', { class: 'b', onclick: () => send({ k: 'shuffle', id: e.id }) }, 'New rhythm'),
        el('button', { class: 'b', 'aria-pressed': e.mute, onclick: () => { setE(e, { mute: !e.mute }); paintPlants(true); } }, 'Mute'), el('button', { class: 'b', onclick: () => send({ k: 'remove', id: e.id }) }, 'Dig up')),
      S.auto ? el('button', { class: 'b', style: 'width:100%;margin-top:8px', 'aria-pressed': !e.held, onclick: () => { if (e.held) send({ k: 'free', id: e.id }); else setE(e, {}); } }, e.held ? 'Let it grow wild' : 'Growing wild') : null);
    box.scrollTop = top;
  }
  if (wasHidden !== box.hidden) stage();
  if (S.page === 'plants') {
    const t = el('div', { class: 'tbl' }, ...['', 'Species', 'Pitch', 'Chance', 'Level', 'Steps', 'Pattern', ''].map(h => el('div', { class: 'h' }, h)));
    for (const e of live.plants) t.append(
      el('div', {}, el('button', { class: 'chk', 'aria-pressed': !e.mute, 'aria-label': 'On', onclick: () => { setE(e, { mute: !e.mute }); paintPlants(true); } }, e.mute ? '' : 'x')),
      el('div', {}, el('button', { class: 'b', style: 'width:100%', onclick: () => { setE(e, { type: (e.type + 1) % 7 }); paintPlants(true); } }, TYPES[e.type])),
      el('div', {}, pitchBox(e)), slider(el('div'), { name: '', get: () => e.prob, set: v => setE(e, { prob: v }) }), slider(el('div'), { name: '', get: () => e.level, set: v => setE(e, { level: v }) }),
      el('div', {}, lenBox(e)), steps(e), el('button', { class: 'x', 'aria-label': 'Dig up', onclick: () => send({ k: 'remove', id: e.id }) }, '×'));
    if (!live.plants.length) t.append(el('div', { class: 'empty' }, 'Nothing grows here yet. Tap in the garden, or plant something here.'));
    tableBox.replaceChildren(el('h2', {}, 'Plants'), el('div', { class: 'scroll' }, t), el('div', { class: 'bar', style: 'margin-top:14px' }, el('button', { class: 'b', disabled: live.plants.length >= E.MAX_PLANTS, onclick: () => send({ k: 'add', u: 0.1 + Math.random() * 0.6, v: 0.5, type: null }) }, 'Plant'), el('button', { class: 'b', onclick: () => send({ k: 'clear' }) }, 'Clear the garden')));
  }
}

/* ----- which plants may grow ----- */
function paintKinds() {
  const all = TYPES.map((_, i) => i), set = k => { S.kinds = k; send({ k: 'kinds', kinds: k }); paintKinds(); }, many = S.kinds.length;
  const row = i => { const on = S.kinds.includes(i); return el('div', { class: 'vrow' + (on && many === 1 ? ' on' : '') }, el('button', { class: 'tick', role: 'checkbox', 'aria-checked': on, 'aria-label': `${TYPES[i]} may grow`, onclick: () => { if (on && many === 1) return toast('One kind of plant has to stay.'); set(on ? S.kinds.filter(k => k !== i) : [...S.kinds, i].sort()); } }, on ? '[x]' : '[ ]'), el('button', { 'aria-label': `Only ${TYPES[i]}`, onclick: () => set([i]) }, el('b', {}, TYPES[i]), MANNER[i])); };
  kindBox.replaceChildren(el('div', { class: 'khead' }, el('h2', {}, 'What may grow'), el('button', { class: 'b', disabled: many === 7, onclick: () => set(all) }, 'All')), el('div', { class: 'kinds' }, ...all.map(row)), el('p', { class: 'habit' }, 'Self-seeding and your taps choose among the ticked plants. Tap a name for only that one. Plants you have placed or changed yourself stay.'));
}

/* ----- source ----- */
const voiceBox = el('div', { class: 'voices' }), rootBox = el('div', { class: 'pick' }), scaleBox = el('div', { class: 'pick' }), ownBox = el('div', { class: 'own' }), keyBox = el('div', { class: 'keys' }), joinBox = el('div');
$('p-source').append(el('div', {}, el('h2', {}, 'Source'), ...(ALONE ? [] : [pSlider('input', null, true)]), joinBox, voiceBox), el('div', {}, rootBox, scaleBox, ownBox, el('div', { class: 'grid2' }, ...['rain', 'wander', 'nature', 'register', 'light', 'direct', 'tempo', 'swing'].map(n => pSlider(n, null, true))), ALONE ? el('button', { id: 'sync', class: 'b', onclick: () => { S.sync = !S.sync; send({ k: 'param', name: 'sync', value: S.sync ? 1 : 0 }); paintSync(); } }, 'Host tempo') : null, el('p', { class: 'habit', id: 'host' })), keyBox);
paintSync();
function paintSource() {
  joinBox.replaceChildren(el('button', { class: 'b wide', 'aria-pressed': S.along, onclick: along }, ALONE ? 'Ensemble plays' : 'Ensemble joins'), el('p', { class: 'habit' }, ALONE ? (S.along ? 'The garden plays these instruments by itself. MIDI and the keys below play them too.' : 'The ensemble rests. Only MIDI and the keys below play these instruments.') : S.along ? 'The garden plays its own instruments together with your sound.' : 'Your sound flows into the stream. The instruments below only sound from the keys or MIDI.'));
  const n = KINDS.filter(k => S.mix.includes(k)).length, alone = v => () => { setP('voice', v); paintSource(); };
  const row = (v, a, b) => { const on = S.mix.includes(v), sel = S.p.voice === v; return el('div', { class: 'vrow' + (sel ? ' on' : '') }, el('button', { class: 'tick', role: 'checkbox', 'aria-checked': on, 'aria-label': `${a} in Mixed`, onclick: () => { S.mix = on ? S.mix.filter(k => k !== v) : [...S.mix, v].sort((x, y) => x - y); if (S.p.voice !== 4) setP('voice', 4); send({ k: 'use', mixed: S.mix }); paintSource(); } }, on ? '[x]' : '[ ]'), el('button', { 'aria-pressed': sel, onclick: alone(v) }, el('b', {}, a), b)); };
  voiceBox.replaceChildren(el('div', { class: 'vrow all' + (S.p.voice === 4 ? ' on' : '') }, el('button', { 'aria-pressed': S.p.voice === 4, onclick: alone(4) }, el('b', {}, 'Mixed'), n ? `${n} of ${KINDS.length} play together` : 'none ticked')), el('div', { class: 'vlist' }, ...KINDS.map(k => row(k, ...VOICES[k]))));
  rootBox.replaceChildren(...NOTES.map((t, i) => el('button', { class: S.p.root === i ? 'on' : '', onclick: () => { setP('root', i); paintSource(); paintKeys(); } }, t)));
  scaleBox.replaceChildren(...SCALES.map((t, i) => el('button', { class: S.p.scale === i ? 'on' : '', onclick: () => { setP('scale', i); paintSource(); paintKeys(); } }, t)), el('button', { class: S.p.scale === OWN ? 'on' : '', onclick: () => { if (!S.own.length) setOwn(E.SCALES[S.p.scale] || E.SCALES[0]); setP('scale', OWN); paintSource(); paintKeys(); } }, 'your own'));
  paintOwn();
}
// Your own scale: the twelve notes from the key and up. It is kept as steps above the key, so that it follows when the key changes.
const setOwn = notes => { S.own = [...notes]; send({ k: 'own', own: S.own }); };
function paintOwn() {
  ownBox.hidden = S.p.scale !== OWN; if (ownBox.hidden) return;
  ownBox.replaceChildren(el('div', { class: 'twelve' }, ...NOTES.map((_, i) => { const on = i === 0 || S.own.includes(i), t = NOTES[(S.p.root + i) % 12]; return el('button', { class: (on ? 'on' : '') + (i ? '' : ' root'), 'aria-pressed': on, 'aria-label': `${t} in the scale`, onclick: () => { if (!i) return toast(`${t} is the key, so it is always in the scale. Choose another key above.`); setOwn(on ? S.own.filter(k => k !== i) : [...new Set([0, ...S.own, i])].sort((a, b) => a - b)); paintOwn(); paintKeys(); } }, t); })), el('p', { class: 'habit' }, `Tap the notes you want. ${S.own.length || 1} of 12 are in, counted from ${NOTES[S.p.root]}. New seed keeps your scale and its key.`));
}
const scaleNow = () => S.p.scale === OWN ? (S.own.length ? S.own : E.SCALES[0]) : E.SCALES[S.p.scale];
function paintKeys() { const sc = scaleNow(), count = Math.min(15, sc.length * 3); keyBox.style.setProperty('--n', count); keyBox.style.setProperty('--m', Math.min(8, count)); keyBox.replaceChildren(...Array.from({ length: count }, (_, d) => { const k = el('button', { class: d % sc.length === 0 ? 'root' : '' }, NOTES[(S.p.root + sc[d % sc.length]) % 12]); k.deg = d; return k; })); }
const held = new Map();
const strike = async (e, first) => { const k = document.elementFromPoint(e.clientX, e.clientY), b = k && k.closest('.keys button'), old = held.get(e.pointerId); if (b === old && !first) return; if (old) old.classList.remove('hit'); held.set(e.pointerId, b); if (!b) return; b.classList.add('hit'); const sc = scaleNow(), at = S.p.scale === OWN ? { midi: 48 + S.p.root + Math.round(S.p.register * 2) * 12 + Math.floor(b.deg / sc.length) * 12 + sc[b.deg % sc.length] } : { deg: b.deg }; send({ k: 'note', ...at, vel: 0.6 + 0.35 * clamp((e.clientY - b.getBoundingClientRect().top) / b.offsetHeight, 0, 1) }); };
keyBox.addEventListener('pointerdown', e => { keyBox.setPointerCapture(e.pointerId); strike(e, true); }); keyBox.addEventListener('pointermove', e => { if (held.has(e.pointerId)) strike(e); });
['pointerup', 'pointercancel'].forEach(t => keyBox.addEventListener(t, e => { const b = held.get(e.pointerId); if (b) b.classList.remove('hit'); held.delete(e.pointerId); }));

/* ----- climate ----- */
const meter = el('u'), mistBox = el('div', { class: 'order' });
function paintMist() { const on = !!S.p.mistLast; mistBox.replaceChildren(el('button', { class: 'b', 'aria-pressed': on, onclick: () => { setP('mistLast', on ? 0 : 1); paintMist(); } }, 'Mist last')); }
$('p-climate').append(el('h2', {}, 'Climate'), el('div', { class: 'meter', 'aria-hidden': 'true' }, meter), el('div', { class: 'grid2' }, ...[...(ALONE ? [] : ['mix']), 'stream', 'cutting', 'growth', 'wind', 'cycle', 'echo', 'mist', 'sway', 'autumn', 'volume'].map(n => (n === 'mist' ? el('div', {}, pSlider(n), mistBox) : pSlider(n)))));

/* ----- messages and help ----- */
let toastT; function toast(text) { const t = $('toast'); t.textContent = text; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, 4500); }
$('help').onclick = () => { $('info').replaceChildren(el('h2', {}, 'How to tend the garden'), el('p', {}, (ALONE ? 'What the ensemble and you play' : 'What plays above this effect') + ' flows into the stream, drifts to the right and is gone after eight seconds. Every leaf is a note. The plants drink whatever drifts past their roots, and ' + (ALONE ? 'answer with new music made from it.' : 'they are what you hear when the sound is wet.')),
  el('dl', {}, ...[['Tap', 'in the garden to plant. The root drinks the sound at that spot: further right is older sound. In the stream the pitch is unchanged, above it the plant sounds higher and below it lower, in four even steps each way.'], ['Drag', 'a plant to a new place and it drinks new sound.'], ['Hold', 'a finger in the water and move it: you play the stream directly.'], ALONE ? ['Ensemble', 'the garden plays by itself. Switch it off to play everything yourself. MIDI notes sent to this instrument always sound, with the instruments chosen on the Source page.'] : ['Dry / wet', 'from only your sound to only the garden.'], ['Self-seeding', 'the garden plants and digs up by itself. Whatever you touch is left alone.'], ...(ALONE ? [['Rain', 'how many notes the ensemble plays.'], ['Host tempo', 'on the Source page: follow the tempo of the host. Without it, every seed has a tempo of its own.']] : [['Ensemble joins', "on the Source page: the garden's own instruments play too. MIDI notes sent to this effect play them as well."]]), ['What may grow', 'on the Plants page: choose which plants the garden and your taps may plant.'], ['Your own scale', 'on the Source page: choose its notes. It is used by the ensemble and the keys. MIDI plays whatever you play.'], ['Stream', 'the speed of time. Try slowing it down in the middle of a piece.'], ['Cycle', 'what you hear flows back and is drunk again.'], ['Tempo', 'comes from the host.']].flatMap(([x, y]) => [el('dt', {}, x), el('dd', {}, y)])), el('button', { class: 'b', onclick: () => $('info').close() }, 'Close')); $('info').showModal(); };

/* ----- drawing ----- */
function stage() { const m = $('main').getBoundingClientRect(), small = innerWidth < 700, ins = $('insp').hidden || S.page !== 'garden' ? 0 : 292; garden.setStage({ top: m.top, bottom: innerHeight - m.bottom + (small && ins ? m.height * 0.62 : 0), right: small ? 0 : ins }); }
function size() { if (!innerWidth || !innerHeight) return; document.documentElement.style.setProperty('--top', $('top').offsetHeight + 'px'); garden.resize(); stage(); }
addEventListener('resize', size);
let lastDraw = 0;
function frame(now) {
  requestAnimationFrame(frame); if (now - lastDraw < 30 || !garden.cols) return; lastDraw = now;
  garden.draw(now, { playing: live.playing, clk: live.clk, cycle: S.p.cycle, wind: S.p.wind, sway: S.p.sway, plants: live.plants, sel: live.sel, labels: S.page === 'garden', names: TYPES, touches: [...live.touches.values()] });
  if (S.page === 'climate') { meter.style.width = clamp(live.level * 100, 0, 100) + '%'; live.level *= 0.94; }
  if (S.page === 'plants' || !$('insp').hidden) document.querySelectorAll('.steps').forEach(b => { const i = live.plants.findIndex(e => e.id === b.eid), h = live.playing ? live.heads[i] : -1; if (b.h !== h) { if (b.children[b.h]) b.children[b.h].classList.remove('now'); if (b.children[h]) b.children[h].classList.add('now'); b.h = h; } });
}
window.receive = receive; window.garden = { S, live, view: garden, send, setP };
(async () => {
  try { await Promise.race([Promise.all([document.fonts.load('33px "Departure Mono"', 'A≈█♣│'), document.fonts.load('14px "Spline Mono"')]), new Promise(r => setTimeout(r, 2500))]); } catch (e) {}
  size(); look(); paintTop(); paintSource(); paintKeys(); paintMist(); paintKinds(); go('garden'); requestAnimationFrame(frame); send({ k: 'ready' });
})();
})();
