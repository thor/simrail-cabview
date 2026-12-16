// Coordinate mapping of web/input.mjs. Run: node --test web/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toModule, gameTap, tapPoint, flushInput, localTap, holdOf, LONG_PRESS, MAX_HOLD, PRESS, RELEASE, MOVE } from './input.mjs';
import { clientToRegion } from './swipe.mjs';

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);

test('DMI, whole display, canvas at scale 1 shown 1:1', () => {
  const display = { x: 0, y: 0, w: 640, h: 480 };
  const at = (cx, cy) => toModule(cx, cy, { rect: { left: 0, top: 0, width: 640, height: 480 }, canvas: [640, 480], display });
  // dmi_taps.mjs: DMI pixel (194, 325) is area C1; the ABI wants x / 640, 1 - y / 480.
  const p = at(194, 325);
  near(p.x, 194 / 640); near(p.y, 1 - 325 / 480); assert.ok(p.inside);
  near(at(0, 0).y, 1); near(at(0, 480).y, 0);
});

test('cropped region, scale 1.5, letterboxed (object-fit: contain), offset rect', () => {
  // E186 sheet 2048x2048, region "radio" = 1280,12,480,292 drawn at scale 1.5:
  // canvas 720x438, shown in a 1440x1000 CSS box at (10, 20) -> factor 2,
  // content 1440x876, letterbox 62 px top and bottom.
  const display = { x: 0, y: 0, w: 2048, h: 2048 };
  const view = { x: 1280, y: 12, w: 480, h: 292 };
  const opts = { rect: { left: 10, top: 20, width: 1440, height: 1000 }, canvas: [720, 438], view, scale: 1.5, display };
  // Display point (1400, 100): canvas px ((1400-1280)*1.5, (100-12)*1.5) = (180, 132),
  // CSS (10 + 180*2, 20 + 62 + 132*2) = (370, 346).
  const p = toModule(370, 346, opts);
  near(p.x, 1400 / 2048); near(p.y, 1 - 100 / 2048); assert.ok(p.inside);
  // Top-left of the content is the region's corner.
  const c = toModule(10, 82, opts);
  near(c.x, 1280 / 2048); near(c.y, 1 - 12 / 2048);
  // The letterbox is outside.
  assert.equal(toModule(370, 50, opts).inside, false);
});

test('object-fit: fill stretches each axis on its own', () => {
  const display = { x: 0, y: 0, w: 640, h: 480 };
  const p = toModule(500, 150, { rect: { left: 0, top: 0, width: 1000, height: 300 }, canvas: [640, 480], fit: 'fill', display });
  near(p.x, 0.5); near(p.y, 0.5);
});

test('a tap on the game DMI: one tap command in module coordinates', () => {
  const draw = { displayPos: [0, 0], displaySize: [640, 480] };
  // DMI pixel (194, 325), area C1 (as above).
  assert.equal(gameTap('dmi', 194, 325, draw), 'tap dmi 0.3031 0.3229');
  const [x, y] = tapPoint(194, 325, draw);
  near(x, 194 / 640); near(y, 1 - 325 / 480);
});

test('a tap on a cropped region maps into the whole sheet (view: clientToRegion, then gameTap)', () => {
  // Dragon2's second slot (0,768,1024,768) of its 1024x2304 sheet, shown 512x384 at client (100, 50).
  const canvas = { getBoundingClientRect: () => ({ left: 100, top: 50, width: 512, height: 384 }) };
  const p = clientToRegion(canvas, [0, 768, 1024, 768], 100 + 256, 50 + 192);
  assert.deepEqual(p, { x: 512, y: 1152 });
  const draw = { displayPos: [0, 0], displaySize: [1024, 2304] };
  assert.equal(gameTap('dragon2', p.x, p.y, draw), 'tap dragon2 0.5000 0.5000');
  near(tapPoint(0, 768, draw)[1], 1 - 768 / 2304); // the slot's top edge
});

test('flushInput: one press or release per call, waits for a listener, moves coalesce into the next', () => {
  const got = [];
  let listening = false;
  const screen = { ui: { input: (...e) => listening && got.push(e) } };
  const q = [[PRESS, 0.5, 0.5], [MOVE, 0.6, 0.5], [RELEASE, 0.6, 0.5]];
  assert.equal(flushInput(q, screen), 0); // no listener: kept
  listening = true;
  assert.equal(flushInput(q, screen), 1);
  assert.equal(flushInput(q, screen), 2); // the move and the release
  assert.equal(flushInput(q, screen), 0);
  assert.deepEqual(got, [[PRESS, 0.5, 0.5], [MOVE, 0.6, 0.5], [RELEASE, 0.6, 0.5]]);
});

test('localTap: press, then release in the next frame (before the relayed EVC answer)', () => {
  const got = [];
  const screen = { ui: { input: (...e) => got.push(e) } };
  const q = localTap(0.25, 0.75);
  const frames = [];
  for (let f = 0; q.length; f++) if (flushInput(q, screen)) frames.push(f);
  assert.deepEqual(got, [[PRESS, 0.25, 0.75], [RELEASE, 0.25, 0.75]]);
  assert.deepEqual(frames, [0, 1]);
});

test('holdOf: short presses are plain taps, long ones keep their length up to the cap', () => {
  assert.equal(holdOf(120), 0);
  assert.equal(holdOf(LONG_PRESS - 1), 0);
  assert.equal(holdOf(2104.6), 2105);
  assert.equal(holdOf(9000), MAX_HOLD);
});

test('a long press on the game DMI: the hold as the tap command\'s 4th argument', () => {
  const draw = { displayPos: [0, 0], displaySize: [640, 480] };
  assert.equal(gameTap('dmi', 410, 220, draw, 2100), 'tap dmi 0.6406 0.5417 2100');
  assert.equal(gameTap('dmi', 410, 220, draw, 0), 'tap dmi 0.6406 0.5417');
});

test('localTap with a hold: the release comes hold ms (host clock) after the press', () => {
  const got = [];
  const screen = { ui: { input: (type, x, y) => got.push([type, now]) } };
  const q = localTap(0.25, 0.75, 2000);
  let now = 1000;
  for (; q.length; now += 16) flushInput(q, screen, now);
  assert.deepEqual(got, [[PRESS, 1000], [RELEASE, 3016]]); // the wait starts the frame after the press
});

test('canvas sized for devicePixelRatio 2 (scale 2) maps the same display point', () => {
  const display = { x: 0, y: 0, w: 640, h: 480 };
  const p = toModule(320, 240, { rect: { left: 0, top: 0, width: 640, height: 480 }, canvas: [1280, 960], scale: 2, display });
  near(p.x, 0.5); near(p.y, 0.5);
});
