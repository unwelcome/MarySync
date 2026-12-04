// These functions are passed to chrome.scripting and run in the target document.
export function site(player, activate) {
  const active = document.querySelector(".player-block.active")?.id;
  const id = player === "kodik" ? "player-alt" : "player-online";
  if (activate && active !== id) {
    const button = document.querySelector(
      player === "kodik" ? ".player-btn[onclick*=alt]" : ".player-btn[onclick*=online]",
    );
    if (!button) return false;
    button.click();
  }
  return {
    active: active === "player-alt" ? "kodik" : "videohub",
    frames: [...document.querySelectorAll("#player-alt iframe[src]")]
      .map(frame => frame.src)
      .filter(src => new URL(src).hostname === "kodikplayer.com"),
  };
}

export async function videoHub(command, value) {
  const player = document.querySelector("video-player");
  const api = player?.api;
  const state = api?.getState?.();
  if (!state?.currentVoice) return null;

  if (command === "read") {
    return {
      selection: {
        season: state.currentSeason ? String(state.currentSeason.name) : null,
        episode: state.currentEpisode ? String(state.currentEpisode.name) : null,
        voice: String(state.currentVoice.name),
      },
      duration: api.getDuration() || 0,
      time: api.getCurrentTime() || 0,
      paused: !api.isPlaying(),
      ready: Boolean(state.isIframePlayerInit && !state.isShowAdPlayer && api.getDuration() > 0),
    };
  }
  if (command === "season") {
    if (!state.seasons?.[value]) return { error: "Сезон недоступен в VideoHub." };
    api.selectSeason(value);
  }
  if (command === "episode") {
    if (!state.currentSeason?.episodes?.[value]) return { error: "Серия недоступна в VideoHub." };
    api.selectEpisode(value);
  }
  if (command === "voice") {
    const voice = player.navigationController?.resolveVoice(value);
    if (!voice) return { error: "Озвучка недоступна для этой серии VideoHub." };
    player.setVoice(voice, api.isPlaying());
  }
  if (command === "play") api.play();
  if (command === "pause") api.pause();
  if (command === "seek") api.setCurrentTime(value);
  return { ok: true };
}

export async function kodik(command, value) {
  const controls = {
    season: document.querySelector(".serial-seasons-box select"),
    episode: document.querySelector(".serial-series-box select"),
    voice: document.querySelector(".serial-translations-box select, .movie-translations-box select"),
  };
  const video = document.querySelector(".player_box video, video");
  const selectedEpisode = controls.episode?.selectedOptions[0];
  if (!controls.episode && !controls.voice && !video) return null;

  if (command === "read") {
    return {
      selection: {
        season: controls.season?.value ?? null,
        episode: controls.episode?.value ?? null,
        voice: controls.voice?.value ?? (window.translationId == null ? null : String(window.translationId)),
      },
      // Kodik can offer an episode with a fallback translation.
      fallbackVoice: selectedEpisode?.dataset.otherTranslation === "true"
        ? selectedEpisode.dataset.translationTitle || "другая озвучка"
        : null,
      duration: Number.isFinite(video?.duration) ? video.duration : 0,
      time: video?.currentTime ?? 0,
      paused: video?.paused ?? true,
      ready: Boolean(video?.readyState >= 1 && Number.isFinite(video.duration) &&
        !document.querySelector(".is-ad-playing, .is-splash.is-ad")),
    };
  }
  if (Object.hasOwn(controls, command)) {
    const select = controls[command];
    const option = select && [...select.options].find(item => item.value === value && !item.disabled);
    if (!option) return { error: `Kodik: вариант «${value}» недоступен (${command}).` };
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
  return { ok: true };
}
