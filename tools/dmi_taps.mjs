// Turn a key string into DMI taps for src/cohost.mjs (INPUT=...).
//
// usage: node tools/dmi_taps.mjs [--touch] <start ms> <step ms> <keys>
// Soft-key layout (series with "SoftKeys": true in etcs/config.json, e.g. E186):
//   0-9 = bottom keypad keys F1..F10 (also menu items 1-10), E = Enter (right column),
//   Y = "Train data entry complete? Yes" field, + / - = Yes / No keypad keys.
// --touch layout (touch-screen series, e.g. 36WEd; the in-game layout):
//   0-9 = on-screen keypad digits (in the Level window 1 = Level 1, 2 = Level 2, 5 = SHP),
//   E = accept the data field of a one-field window (Driver ID, Level, TRN),
//   V = accept "Validate train data" (Yes is preselected), a/b/c = accept
//   train data field 1/2/3, Y = "Train data entry complete? Yes",
//   S/T/L/D/R = main menu Start / Train Data / Level / Driver ID / Train running number,
//   A = area C1 (mode / level acknowledgement symbol).
// Both: . = wait one step, ! after a key = hold it 2500 ms (leave room with dots).
// e.g.  $env:INPUT = node tools/dmi_taps.mjs 4000 400 "12E"
const KEYPAD_Y = 455;
const key = n => [31 + 64 * n, KEYPAD_Y]; // F1 is key 0
const SOFT = {
  ...Object.fromEntries([...'123456789'].map((c, i) => [c, key(i)])),
  0: key(9),
  E: [619, 390],
  Y: [167, 405],
  '+': key(7),
  '-': key(6),
};
// On-screen keypad: 3 columns at x 384/486/588, rows at y 240/290/340/390.
const pad = (col, row) => [384 + 102 * col, 240 + 50 * row];
const TOUCH = {
  ...Object.fromEntries([...'123456789'].map((c, i) => [c, pad(i % 3, Math.floor(i / 3))])),
  0: pad(1, 3),
  E: [486, 90],
  V: [486, 40],
  a: [588, 40], b: [588, 90], c: [588, 140],
  Y: [167, 440],
  S: [410, 70], D: [563, 70], T: [410, 120], L: [410, 170], R: [563, 170],
  A: [194, 325],
};

const args = process.argv.slice(2);
const touch = args[0] === '--touch' && args.shift();
const [start, step, keys] = args;
if (!keys) {
  console.error('usage: node tools/dmi_taps.mjs [--touch] <start ms> <step ms> <keys>');
  process.exit(1);
}
const KEYS = touch ? TOUCH : SOFT;
let t = Number(start);
const taps = [];
for (const c of keys) {
  if (c === '!') {
    // Hold the previous key 2500 ms (delay-type buttons such as the SR acknowledgement).
    taps[taps.length - 1] += ':2500';
    continue;
  }
  if (c !== '.') {
    if (!KEYS[c]) throw new Error(`unknown key ${c}`);
    taps.push(`${t}:${KEYS[c].join(':')}`);
  }
  t += Number(step);
}
console.log(taps.join(';'));
