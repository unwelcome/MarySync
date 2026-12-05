export async function kodik(command, value) {
  const controls = {
    season: document.querySelector(".serial-seasons-box select"),
    episode: document.querySelector(".serial-series-box select"),
    voice: document.querySelector(".serial-translations-box select, .movie-translations-box select"),
  };
  const video = document.querySelector(".player_box video") ?? document.querySelector("video");
  const selectedEpisode = controls.episode?.selectedOptions[0];
  if (command === "read" && !controls.episode && !controls.voice && !video && window.translationId == null) return null;

  const optionFor = (control, id) => control && [...control.options].find(
    option => option.value === id && !option.disabled,
  );

  if (command === "read") {
    return {
      selection: {
        season: controls.season?.value ?? null,
        episode: controls.episode?.value ?? null,
        voice: window.translationId == null ? controls.voice?.value ?? null : String(window.translationId),
      },
      canSelectTranslation: Boolean(controls.voice),
      // Kodik can offer an episode with a fallback translation.
      fallbackVoice: selectedEpisode?.dataset.otherTranslation === "true"
        ? selectedEpisode.dataset.translationTitle || "другая озвучка"
        : null,
      duration: Number.isFinite(video?.duration) ? video.duration : 0,
      time: video?.currentTime ?? 0,
      paused: video?.paused ?? true,
      rate: video?.playbackRate ?? null,
      buffering: Boolean(video && !video.paused && (video.seeking || video.readyState < 3)),
      sampledAt: Date.now(),
      ready: Boolean(video?.readyState >= 1 && Number.isFinite(video.duration) &&
        !document.querySelector(".is-ad-playing, .is-splash.is-ad")),
    };
  }
  if (command === "translationSource") {
    const option = optionFor(controls.voice, value.voice);
    if (!option) return { error: `Перевод № ${value.voice} недоступен в текущем сезоне Kodik.` };
    // The translation handler reads both selectors before navigating.
    // Firing the episode handler first would load the previous translation.
    const episode = optionFor(controls.episode, value.episode);
    if (episode) controls.episode.value = episode.value;
    controls.voice.value = option.value;
    controls.voice.dispatchEvent(new Event("change", { bubbles: true }));
    return { ok: true };
  }
  if (command === "season" || command === "episode") {
    const select = controls[command];
    const option = optionFor(select, value);
    const label = command === "season" ? "Сезон" : "Серия";
    if (!option) return { error: `${label} «${value}» недоступен в Kodik.` };
    if (command === "episode" && option.dataset.otherTranslation === "true") {
      return { error: `Для этой серии Kodik предлагает другую озвучку: ${option.dataset.translationTitle || "без названия"}.` };
    }
    select.value = option.value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
    return { ok: true };
  }
  if (command === "play" && !video) {
    const button = document.querySelector(".play_background .play_button");
    if (!button) return { error: "Кнопка запуска Kodik пока недоступна." };
    button.click();
    return { ok: true };
  }
  if (!video) return { error: "Сначала запустите видео в Kodik." };
  if (command === "play") {
    try {
      await video.play();
    } catch {
      return { error: "Запустите видео вручную в плеере Kodik и повторите команду." };
    }
  }
  if (command === "pause") video.pause();
  if (command === "seek") video.currentTime = value;
  if (command === "rate") {
    if (window.player?.api?.setSpeed) window.player.api.setSpeed(value);
    else video.playbackRate = value;
  }
  return { ok: true };
}

