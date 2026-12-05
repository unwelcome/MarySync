// Runs in YummyAnime's main world. Use the same callbacks as the site's controls.
export function yummy(command, target) {
  const root = document.querySelector("#video");
  const frame = root?.querySelector('iframe[title="Видео"]');
  if (command === "read" && root && !root.classList.contains("active") && !root.__k) {
    document.querySelector('.video-header [data-id="#video"]')?.click();
  }

  function component(node, accepts) {
    if (!node) return null;
    if (accepts(node.props)) return node;
    for (const child of node.__k ?? []) {
      const found = component(child, accepts);
      if (found) return found;
    }
    return null;
  }

  // The rendered Preact tree exposes the callbacks for both layouts.
  const tree = root?.__k;
  const controls = component(tree, props =>
    props?.selectedVideo && Array.isArray(props.videos) && typeof props.onDubbingAndPlayerSelect === "function")?.props;
  if (!controls) return null;

  const providers = { "Плеер Kodik": "yummy-kodik", "Плеер CVH": "yummy-cvh", "Плеер Alloha": "yummy-alloha" };
  const video = controls.selectedVideo;
  const player = providers[video.data.player];
  if (!player) return { error: `Плеер «${video.data.player}» пока не поддерживается на YummyAnime.` };
  if (command === "read") {
    const key = value => {
      const url = new URL(value, location.href);
      for (const param of ["start", "start_from", "hide_resume_button", "skip_button"]) {
        url.searchParams.delete(param);
      }
      url.searchParams.sort();
      return url.origin + url.pathname + url.search;
    };
    if ((frame && key(frame.src) !== key(video.iframe_url)) || (!frame && !controls.oldDesign)) return null;
    return {
      player, frame: frame?.src ?? null, oldDesign: controls.oldDesign,
      selection: { season: null, episode: String(video.number), voice: video.data.dubbing },
    };
  }

  const matching = controls.videos.find(item => providers[item.data.player] === target.player &&
    item.data.dubbing === target.selection.voice && String(item.number) === target.selection.episode);
  if (!matching) return { error: "На YummyAnime этой серии нет в выбранном плеере и переводе." };
  const differentPlayer = player !== target.player || video.data.dubbing !== target.selection.voice;
  if (controls.oldDesign) {
    // The accordion can close when the episode changes. Use the site's
    // standard layout for this mounted player without changing its preference.
    if (typeof window._onchangeOldDesign !== "function") {
      return { error: "В настройках плеера YummyAnime включите новый вид для смены серии из комнаты." };
    }
    window._onchangeOldDesign(false);
    return { changed: true };
  }
  if (differentPlayer) {
    controls.onDubbingAndPlayerSelect(matching.data.dubbing, matching.data.player);
    return { changed: true };
  }
  if (String(video.number) === target.selection.episode) return { changed: false };
  const episodes = component(tree, props => typeof props?.onVideoSelect === "function" &&
    props.videos?.some(video => video.video_id === matching.video_id))?.props;
  if (!episodes) return { error: "Полоса выбора серий YummyAnime недоступна." };
  episodes.onVideoSelect(matching);
  return { changed: true };
}
