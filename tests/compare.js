// Holds the C++ engine against the one it was ported from:  node tests/compare.js ./play
const { execFileSync } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const Engine = require('../reference/engine.js'), bin = path.resolve(process.argv[2] || './play'), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'garden-')), SR = 48000;
const N = { all: [0, 1, 2, 3, 5, 6, 7, 8, 9, 10, 11, 12] };
function js(seed, blocks, script, input) {
  const e = new Engine(SR, 427), out = new Float32Array(blocks * 256), l = new Float32Array(128), r = new Float32Array(128); let c = 0, notes = 0, hits = 0;
  e.message({ k: 'params', values: Engine.seedling(seed) }); e.reseed(seed);
  if (input) { const n = input.length / 2, a = new Int16Array(n), b = new Int16Array(n); for (let i = 0; i < n; i++) { a[i] = input[i * 2]; b[i] = input[i * 2 + 1]; } e.message({ k: 'file', l: a, r: b, gain: 1, loop: false, along: false }); }
  for (let b = 0; b < blocks; b++) {
    for (; c < script.length && script[c][0] <= b; c++) {
      const [, k, ...a] = script[c], pid = () => { const p = e.plants[a[0] % e.plants.length]; return p && p.id; };
      if (k === 'param') e.message({ k, name: a[0], value: a[1] }); else if (k === 'play') e.message({ k, on: !!a[0] }); else if (k === 'auto') e.message({ k, on: !!a[0] }); else if (k === 'live') e.message({ k: 'mode', mode: 2 }); else if (k === 'along') e.message({ k: 'fileset', values: { along: !!a[0] } });
      else if (k === 'add') e.message({ k, u: a[0], v: a[1], type: a[2] < 0 ? null : a[2] }); else if (k === 'clear') e.message({ k }); else if (k === 'note') e.message({ k, midi: a[0], vel: a[1] }); else if (k === 'touch') e.message({ k, tid: a[0], on: !!a[1], u: a[2], v: a[3] });
      else if (k === 'players') e.message({ k: 'use', current: 0, added: [], mixed: a }); else if (e.plants.length) { if (k === 'set') e.message({ k, id: pid(), values: { v: a[1], size: a[2], level: a[3] } }); else e.message({ k, id: pid() }); }
    }
    e.process(l, r, 128); if (b % 12 === 0) { const s = e.snapshot(); notes += s.notes.length / 2; hits += s.hits.length / 2; }
    for (let i = 0; i < 128; i++) { out[b * 256 + i * 2] = l[i]; out[b * 256 + i * 2 + 1] = r[i]; }
  }
  const s = e.snapshot(); return { out, notes: notes + s.notes.length / 2, hits: hits + s.hits.length / 2 };
}
// A stand-in for a piano: decaying tones, with rests. The first milliseconds follow the fade that the file player has.
function piano(blocks, seed) {
  const n = blocks * 128, o = new Float64Array(n * 2), r = Engine.rngFrom(seed); for (let t = 0; t < n; t += Math.floor((0.2 + r() * 0.9) * SR)) { const f = 440 * 2 ** ((45 + [0, 3, 5, 7, 10, 12, 15, 19, 24][Math.floor(r() * 9)] - 69) / 12), v = 3000 + r() * 6000, pan = r(); for (let i = 0; i < 2.5 * SR && t + i < n; i++) { const x = v * Math.exp(-i / (0.7 * SR)) * Math.min(1, i / 100) * (Math.sin(6.283185 * f * i / SR) + 0.4 * Math.sin(12.56637 * f * i / SR)); o[(t + i) * 2] += x * (1 - pan * 0.6); o[(t + i) * 2 + 1] += x * (0.4 + pan * 0.6); } }
  return Int16Array.from(o, x => Math.max(-32768, Math.min(32767, Math.round(x))));
}
const S = 375, play = [[0, 'play', 1]], tests = [];                 // 375 blocks are one second
for (const seed of [338, 12, 77, 1, 4242, 9999]) tests.push([`seed ${seed}, by itself`, seed, 90, play]);
tests.push(['every instrument', 338, 60, [[0, 'param', 'voice', 4], [0, 'param', 'rain', 1], [0, 'param', 'wander', 1], [0, 'players', ...N.all], ...play]]);
for (const k of N.all) tests.push([`instrument ${k} alone`, 5 + k, 16, [[0, 'param', 'voice', k], [0, 'param', 'rain', 0.9], [0, 'param', 'light', (k % 3) / 2], ...play]]);
tests.push(['played by hand', 427, 60, [...play, [0, 'auto', 0], [S, 'note', 60, 0.8], [S * 2, 'add', 0.1, 0.5, -1], [S * 3, 'add', 0.3, 0.1, 6], [S * 4, 'add', 0.2, 0.9, 3], [S * 5, 'add', 0.15, 0.3, 2], [S * 6, 'touch', 1, 1, 0.2, 0.4], [S * 8, 'touch', 1, 1, 0.5, 0.9], [S * 10, 'touch', 1, 0, 0, 0], [S * 11, 'set', 1, 0.7, 0.9, 1], [S * 12, 'capture', 0], [S * 13, 'shuffle', 2], [S * 14, 'param', 'cutting', 0.9], [S * 16, 'param', 'stream', 0.3], [S * 20, 'param', 'mistLast', 1], [S * 20, 'param', 'autumn', 0.9], [S * 25, 'param', 'sway', 1], [S * 28, 'remove', 1], [S * 28, 'add', 0.4, 0.6, 4], [S * 29, 'add', 0.05, 0.45, 5], [S * 30, 'add', 0.25, 0.2, 1], [S * 35, 'param', 'cycle', 1], [S * 45, 'play', 0], [S * 50, 'play', 1], [S * 54, 'clear']]]);
for (const mix of [1, 0.5, 0]) tests.push([`live sound, dry/wet ${mix}`, 338, 60, [[0, 'live'], [0, 'param', 'volume', 0.8], [0, 'param', 'mix', mix], ...play, [S * 3, 'add', 0.1, 0.5, 0], [S * 5, 'add', 0.2, 0.3, 2], [S * 7, 'add', 0.3, 0.1, 6], [S * 9, 'add', 0.1, 0.9, 3], [S * 30, 'param', 'stream', 0.5]], true]);
tests.push(['live sound with the ensemble', 12, 40, [[0, 'live'], [0, 'along', 1], [0, 'param', 'volume', 0.8], [0, 'param', 'mix', 0.7], ...play], true]);
for (let q = 1; q <= 40; q++) tests.push([`seed ${q * 241 + 3}, the start`, q * 241 + 3, 4, play]);
let bad = 0;
for (const [name, seed, secs, script, live] of tests) {
  const blocks = secs * S, input = live ? piano(blocks, seed) : null, a = js(seed, blocks, script, input); fs.writeFileSync(path.join(tmp, 's'), script.map(x => x.join(' ')).join('\n') + '\n');
  if (live) { let g = 0; fs.writeFileSync(path.join(tmp, 'i'), Buffer.from(Float32Array.from(input, (x, i) => { if (!(i & 1)) g = Math.min(1, g + 0.004); return x * (1 / 32768) * g; }).buffer)); }
  let info; try { info = execFileSync(bin, [seed, blocks, path.join(tmp, 's'), live ? path.join(tmp, 'i') : '-', path.join(tmp, 'o')].map(String)).toString().trim().split(' '); } catch (e) { info = (e.stdout || '').toString().trim().split(' '); bad++; }
  const f = fs.readFileSync(path.join(tmp, 'o')), b = new Float32Array(f.buffer, f.byteOffset, f.length / 4); let d = 0, pk = 0, first = -1; for (let i = 0; i < b.length; i++) { const q = Math.abs(a.out[i] - b[i]); if (!(q <= d)) d = q; if (!(q < 1e-4) && first < 0) first = i; pk = Math.max(pk, Math.abs(a.out[i])); }
  const ok = d < 1e-4 && +info[0] === a.notes && +info[1] === a.hits && info[2] === '0' && pk > 0.01; if (!ok) bad++;
  console.log(`${ok ? 'same' : 'DIFFERENT'}  ${name.padEnd(30)} largest difference ${d.toExponential(1)} of ${pk.toFixed(2)}, notes ${info[0]}/${a.notes}, grains ${info[1]}/${a.hits}, allocations ${info[2]}, cpu ${info[3]}% worst block ${info[4]}%${first < 0 ? '' : `, from ${(first / 2 / SR).toFixed(3)} s`}`);
}
fs.rmSync(tmp, { recursive: true }); console.log(bad ? `${bad} problems` : 'All the same.'); process.exit(bad ? 1 : 0);
