// These functions are passed to chrome.scripting and run in the target document.
export function site(player, activate) {
  const activePlayer = () => document.querySelector(".player-block.active")?.id;
  const id = player === "kodik" ? "player-alt" : "player-online";
  if (activate && activePlayer() !== id) {
    const button = document.querySelector(
      player === "kodik" ? ".player-btn[onclick*=alt]" : ".player-btn[onclick*=online]",
    );
    if (!button) return false;
    button.click();
  }
  return {
    active: { "player-alt": "kodik", "player-online": "videohub" }[activePlayer()] ?? null,
    frames: [...document.querySelectorAll("#player-alt iframe[src]")]
      .map(frame => frame.src)
      .filter(src => new URL(src).hostname === "kodikplayer.com"),
    videoHubFrames: [...(document.querySelector("#player-online video-player")?.shadowRoot
      ?.querySelectorAll("iframe[src]") ?? [])].map(frame => frame.src),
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
      buffering: state.isShowAdPlayer || ["buffering", "waiting", "stalled"].includes(state.state),
      sampledAt: Date.now(),
      ready: Boolean(state.isIframePlayerInit && !state.isShowAdPlayer && api.getDuration() > 0),
    };
  }
  if (command === "checkSource") {
    const season = value.season === null ? null :
      state.seasons?.[value.season] ??
      (String(state.currentSeason?.name) === value.season ? state.currentSeason : null);
    if (value.season !== null && !season) return { error: `Сезон «${value.season}» недоступен в VideoHub.` };
    const episode = value.episode === null ? null : season?.episodes?.[value.episode] ??
      (season === state.currentSeason && String(state.currentEpisode?.name) === value.episode
        ? state.currentEpisode : null);
    if (value.episode !== null && !episode) return { error: `Серия «${value.episode}» недоступна в сезоне «${value.season}» в VideoHub.` };
    const voices = episode ? episode.voices : state.voices;
    if (value.voice !== null && voices && !Object.hasOwn(voices, value.voice)) {
      return { error: `Перевод «${value.voice}» недоступен для этой серии в VideoHub.` };
    }
    return { ok: true };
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
    if (!voice) return { error: `Перевод «${value}» недоступен для этой серии в VideoHub.` };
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
