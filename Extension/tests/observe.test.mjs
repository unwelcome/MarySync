import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../src/content/playback-events.js", import.meta.url), "utf8");

function observer() {
  const handlers = new Map();
  class Video {}
  const context = {
    document: { addEventListener(type, handler) { handlers.set(type, handler); } },
    HTMLVideoElement: Video, performance,
    location: { hostname: "alloha.yani.tv" },
  };
  Object.defineProperty(context, "chrome", {
    get() { throw new Error("Extension context invalidated."); },
  });
  runInNewContext(source, context);
  return {
    take() { return context.marySyncPlayerEvents.splice(0); },
    fire(type) { handlers.get(type)({ type, isTrusted: true, target: new Video() }); },
  };
}

test("interaction and playback listeners never touch the Chrome context", () => {
  const frame = observer();
  frame.fire("pointerdown");
  frame.fire("play");
  frame.fire("pause");
  const [interaction, play, pause] = frame.take();
  assert.equal(interaction.interaction, true);
  assert.equal(play.paused, false);
  assert.ok(play.interactionAt <= play.at);
  assert.equal(pause.paused, true);
  assert.equal(frame.take().length, 0);
});

test("an abandoned document keeps only the last 32 notices", () => {
  const frame = observer();
  for (let i = 0; i < 40; i++) frame.fire("play");
  frame.fire("seeked");
  const events = frame.take();
  assert.equal(events.length, 32);
  assert.equal(events.at(-1).seek, true);
});
