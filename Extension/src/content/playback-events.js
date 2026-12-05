(() => {
  const site = ["borutobase.ru", "ru.yummyani.me"].includes(location.hostname);
  const queue = [];
  globalThis.marySyncPlayerEvents = queue;
  let interactedAt = -Infinity;

  function report(details) {
    // DOM listeners can outlive an extension reload. They only write to a
    // bounded local queue, without touching the old Chrome extension context.
    if (queue.length === 32) queue.shift();
    queue.push({ ...details, at: performance.timeOrigin + performance.now() });
  }

  for (const type of ["pointerdown", "keydown"]) {
    document.addEventListener(type, event => {
      if (!event.isTrusted || (site && event.target.localName !== "video-player")) return;
      interactedAt = performance.now();
      report({ interaction: true });
    }, true);
  }
  function observe(event) {
    if (site ? event.target.localName !== "video-player" : !(event.target instanceof HTMLVideoElement)) return;
    const state = site && event.type === "changeState" ? event.detail?.state : event.type;
    const user = performance.now() - interactedAt < 700;
    const paused = ["pause", "paused"].includes(state) && !event.target.ended ? true :
        ["play", "playing", "playStart"].includes(state) && (site || state === "play") ? false : undefined;
    report({
      seek: event.type === "seeked",
      interactionAt: user ? performance.timeOrigin + interactedAt : null,
      paused,
      ended: event.type === "ended" || event.type === "playComplete",
      ready: ["canplay", "playing", "playStart", "adEnd"].includes(event.type),
    });
  }

  const events = site
    ? ["playStart", "playComplete", "changeState", "episodeChange", "adEnd"]
    : ["play", "playing", "pause", "seeking", "seeked", "waiting", "canplay", "ratechange", "ended"];
  for (const event of events) document.addEventListener(event, observe, true);
})();
