// Turn a key string into DMI taps for src/cohost.mjs (INPUT=...).
//
// usage: node tools/dmi_taps.mjs <start ms> <step ms> <keys>
// keys: 0-9 = bottom keypad keys F1..F10 (also menu items 1-10), E = Enter (right column),
//       Y = "Train data entry complete? Yes" field, + / - = Yes / No keypad keys,
//       . = wait one step.
// e.g.  $env:INPUT = node tools/dmi_taps.mjs 4000 400 "12E"
const KEYPAD_Y = 455;
const key = n => [31 + 64 * n, KEYPAD_Y]; // F1 is key 0
const KEYS = {
  ...Object.fromEntries([...'123456789'].map((c, i) => [c, key(i)])),
  0: key(9),
  E: [619, 390],
  Y: [167, 405],
  '+': key(7),
  '-': key(6),
};

const [start, step, keys] = process.argv.slice(2);
if (!keys) {
  console.error('usage: node tools/dmi_taps.mjs <start ms> <step ms> <keys>');
  process.exit(1);
}
let t = Number(start);
const taps = [];
for (const c of keys) {
  if (c !== '.') {
    if (!KEYS[c]) throw new Error(`unknown key ${c}`);
    taps.push(`${t}:${KEYS[c].join(':')}`);
  }
  t += Number(step);
}
console.log(taps.join(';'));
