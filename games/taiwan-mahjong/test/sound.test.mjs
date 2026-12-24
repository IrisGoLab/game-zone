// What plays when (newSounds) and the sounds themselves (soundSamples). Whether they sound
// right is for a person to hear.

import test from "node:test";
import assert from "node:assert/strict";
import { soundSamples, newSounds, SOUND_NAMES } from "../client/tiles.js";

const view = ({ hand = 1, events = [], waiting = [], id = "a", phase = "playing", auto = false } = {}) => ({
  hand,
  phase,
  you: 0,
  seats: [{ auto }],
  clock: { id },
  game: { events: events.at(-1)?.seq ?? 0, recent: events, waitingFor: waiting },
});
const ev = (...types) => types.map((type, i) => ({ seq: i + 1, type }));

test("the first view after sitting down or coming back is silent", () => {
  const first = newSounds(null, view({ events: ev("deal", "discard", "pong", "discard"), waiting: [0] }));
  assert.deepEqual(first.names, []);
  assert.equal(first.heard.seq, 4);
});

test("each event sounds once", () => {
  let heard = newSounds(null, view({ events: ev("deal") })).heard;
  const events = ev("deal", "discard", "chow", "discard", "pong", "kong", "akong", "ckong", "flower", "draw", "win");
  const next = newSounds(heard, view({ events, phase: "over" }));
  assert.deepEqual(next.names, ["discard", "chow", "discard", "pong", "kong", "kong", "kong", "flower", "draw", "win"]);
  assert.deepEqual(newSounds(next.heard, view({ events, phase: "over" })).names, []);
});

test("a new hand opens with the shuffle; a drawn hand ends low", () => {
  const heard = { hand: 1, seq: 90, turn: null };
  assert.deepEqual(newSounds(heard, view({ hand: 2, events: ev("deal", "flower") })).names, ["deal", "flower"]);
  assert.deepEqual(newSounds({ hand: 1, seq: 1, turn: null }, view({ events: ev("deal", "drawGame"), phase: "over" })).names, ["drawGame"]);
});

test("your turn sounds once for each decision, and not while the computer plays for you", () => {
  const heard = newSounds(null, view({ events: ev("deal") })).heard;
  const mine = newSounds(heard, view({ events: ev("deal", "draw"), waiting: [0], id: "b" }));
  assert.deepEqual(mine.names, ["draw", "turn"]);
  assert.deepEqual(newSounds(mine.heard, view({ events: ev("deal", "draw"), waiting: [0], id: "b" })).names, []);
  assert.deepEqual(newSounds(heard, view({ events: ev("deal", "draw"), waiting: [0], id: "b", auto: true })).names, ["draw"]);
});

test("after the link was down, what was missed stays missed", () => {
  const heard = { hand: 1, seq: 1, turn: null };
  const back = newSounds(heard, view({ hand: 3, events: ev("deal", "discard", "discard", "discard"), waiting: [0] }), true);
  assert.deepEqual(back.names, []);
  assert.deepEqual([back.heard.hand, back.heard.seq], [3, 4]);
});

test("every sound is short, in range, not silent, and the meld sounds differ", () => {
  for (const name of SOUND_NAMES) {
    const samples = soundSamples(name, 22050);
    assert.ok(samples.length > 0 && samples.length <= 22050, `${name}: at most a second`);
    assert.ok(samples.every((x) => x >= -1 && x <= 1), name);
    assert.ok(samples.some((x) => Math.abs(x) > 0.1), `${name} is audible`);
  }
  assert.notDeepEqual(soundSamples("chow"), soundSamples("pong"));
  assert.notDeepEqual(soundSamples("pong"), soundSamples("kong"));
  assert.throws(() => soundSamples("nothing"));
});
