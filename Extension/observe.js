(() => {
  const site = ["borutobase.ru", "ru.yummyani.me"].includes(location.hostname);
  const player = location.hostname === "kodikplayer.com" ? "kodik" : "videohub";
  let interactedAt = -Infinity;
  for (const type of ["pointerdown", "keydown"]) {
    document.addEventListener(type, event => {
      if (!event.isTrusted || (site && event.target.localName !== "video-player")) return;
      interactedAt = performance.now();
      void chrome.runtime.sendMessage({ command: "player-event", player, interaction: true }).catch(() => {});
    }, true);
  }
  function observe(event) {
    if (site ? event.target.localName !== "video-player" : !(event.target instanceof HTMLVideoElement)) return;
    const state = site && event.type === "changeState" ? event.detail?.state : event.type;
    const user = performance.now() - interactedAt < 700;
    const paused = ["pause", "paused"].includes(state) && !event.target.ended ? true :
        ["play", "playing", "playStart"].includes(state) && (site || state === "play") ? false : undefined;
    void chrome.runtime.sendMessage({
      command: "player-event",
      player,
      seek: event.type === "seeked",
      user,
      paused,
      ended: event.type === "ended" || event.type === "playComplete",
      ready: ["canplay", "playing", "playStart", "adEnd"].includes(event.type),
    }).catch(() => {});
  }

  const events = site
    ? ["playStart", "playComplete", "changeState", "episodeChange", "adEnd"]
    : ["play", "playing", "pause", "seeking", "seeked", "waiting", "canplay", "ratechange", "ended"];
  for (const event of events) document.addEventListener(event, observe, true);
})();
