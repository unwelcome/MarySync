import assert from "node:assert/strict";
import test from "node:test";
import { isPaused, playbackActions, positionAt } from "../playback.js";

test("the position advances at the host's rate and freezes while buffering", () => {
  const state = { time: 20, recordedAt: 1000, rate: 1.5, paused: false };
  assert.equal(positionAt(state, 3000), 23);
  assert.equal(positionAt(state, 500), 20);
  assert.equal(positionAt({ ...state, rate: undefined }, 3000), 22);
  assert.equal(positionAt({ ...state, buffering: true }, 3000), 20);
  assert.equal(positionAt({ ...state, paused: true }, 3000), 20);
  assert.equal(positionAt({ ...state, time: null }, 3000), null);
});

test("room tolerance applies to drift while explicit seeks take effect immediately", () => {
  const local = { time: 40, rate: 1, duration: 100 };
  const remote = { paused: false, rate: 1.5 };
  assert.deepEqual(playbackActions(local, remote, 41, 1000, false), {
    paused: false, seek: null, rate: 1.5,
  });
  assert.equal(playbackActions(local, remote, 41.5, 1000, false).seek, 41.5);
  assert.equal(playbackActions(local, remote, 40.1, 1000, true).seek, 40.1);
  assert.equal(playbackActions(local, remote, 110, 0, true).seek, 100);
  assert.equal(playbackActions({ ...local, sampledAt: 100 }, remote, 41.1, 1000, false, 300).seek, null);
});

test("a guest catches up on resuming, while host buffering pauses the room", () => {
  const local = { time: 20, duration: 120, rate: 1, buffering: true };
  assert.equal(playbackActions(local, { paused: false }, 22, 1000, false).seek, null);
  assert.equal(playbackActions({ ...local, buffering: false }, { paused: false }, 22, 1000, false).seek, 22);
  assert.equal(isPaused({ paused: false, buffering: true }), true);
  assert.equal(playbackActions(local, { paused: false, buffering: true }, 22, 1000, false).seek, 22);
});
