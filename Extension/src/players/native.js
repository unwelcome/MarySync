export async function videoHubMedia(command, value) {
  const alloha = location.hostname === "alloha.yani.tv";
  const selector = alloha ? "video#player" : "video";
  const videos = [...document.querySelectorAll(selector)].filter(
    video => video.currentSrc && video.readyState > 0 && (alloha || video.getClientRects().length > 0),
  );
  const video = videos.find(video => !video.paused) ?? videos[0];
  if (!video) return null;
  if (command === "rate") video.playbackRate = value;
  if (command === "seek") video.currentTime = value;
  if (command === "pause") video.pause();
  if (command === "play") await video.play();
  return {
    time: video.currentTime,
    duration: video.duration,
    paused: video.paused,
    rate: video.playbackRate,
    buffering: !video.paused && (video.seeking || video.readyState < 3),
    sampledAt: Date.now(),
    ready: Number.isFinite(video.duration) && video.duration > 0,
  };
}
