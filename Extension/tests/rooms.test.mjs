import assert from "node:assert/strict";
import test from "node:test";
import { roomController } from "../src/sync/rooms.js";

test("the participant who resumes is left playing while the shared state arrives", async t => {
  const settle = () => new Promise(resolve => setImmediate(resolve));
  for (const [role, toleranceMs] of [["host", 1000], ["guest", 2000]]) {
    await t.test(`${role}, ${toleranceMs} ms`, async t => {
      t.mock.timers.enable({ apis: ["setInterval"] });
      let socket;
      class TestSocket extends EventTarget {
        static OPEN = 1;
        readyState = TestSocket.OPEN;
        sent = [];
        constructor() { super(); socket = this; }
        send(data) { this.sent.push(JSON.parse(data)); }
        message(data) { this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(data) })); }
        close() { this.dispatchEvent(new Event("close")); }
      }
      const { WebSocket, chrome } = globalThis;
      t.after(() => Object.assign(globalThis, { WebSocket, chrome }));
      globalThis.WebSocket = TestSocket;
      const session = { get: async () => ({}), set: async () => {}, remove: async () => {} };
      globalThis.chrome = {
        storage: { session },
        tabs: { get: async () => ({ status: "complete" }), onRemoved: { addListener() {} } },
        webNavigation: { onCommitted: { addListener() {} } },
      };
      const source = { player: "yummy-alloha", url: "https://old.yummyani.me/catalog/item/test",
        selection: { season: "1", episode: "14", voice: "Test" }, time: 896 };
      const pausedState = { ...source, paused: true, version: 3, pauseVersion: 3 };
      let localPaused = true;
      let events = [];
      const applications = [];
      const controller = roomController({
        capture: async () => ({ state: { ...source, paused: localPaused } }),
        synchronize: async (_tabId, state) => {
          applications.push(state.paused);
          localPaused = state.paused;
          return {};
        },
        readEvents: async () => events.splice(0),
        preferences: { get: async () => ({ server: "https://example.test", nickname: "Test" }) },
      });
      await controller.command({ tabId: 1, command: "room-create", value: { toleranceMs, mode: "shared" } });
      socket.message({
        type: "joined", room: "room", role, mode: "shared", toleranceMs, state: pausedState,
      });
      await settle();
      applications.length = 0;
      localPaused = false;
      const at = performance.timeOrigin + performance.now();
      events.push({ player: source.player, at, interactionAt: at, paused: false });
      t.mock.timers.tick(200);
      await settle();
      assert.deepEqual(socket.sent.filter(msg => msg.type === "pause"),
        [{ type: "pause", paused: false, version: 3 }]);

      t.mock.timers.tick(1300);
      await settle();
      assert.deepEqual(applications, []);
      assert.equal(localPaused, false);

      socket.message({ type: "state", state: { ...pausedState, paused: false, version: 4, pauseVersion: 4 } });
      await settle();
      assert.equal(localPaused, false);
      assert.ok(applications.every(paused => !paused));
      await controller.command({ tabId: 1, command: "room-leave" });
    });
  }
});
