(() => {
  const site = location.hostname === "borutobase.ru";
  const player = location.hostname === "kodikplayer.com" ? "kodik" : "videohub";
  function observe(event) {
    if (site ? event.target.localName !== "video-player" : !(event.target instanceof HTMLVideoElement)) return;
    void chrome.runtime.sendMessage({
      command: "player-event",
      player,
      seek: event.type === "seeked",
      ready: ["canplay", "playing", "playStart", "adEnd"].includes(event.type),
    }).catch(() => {});
  }

  const events = site
    ? ["playStart", "playComplete", "changeState", "episodeChange", "adEnd"]
    : ["play", "playing", "pause", "seeking", "seeked", "waiting", "canplay", "ratechange", "ended"];
  for (const event of events) document.addEventListener(event, observe, true);
})();
