export function isPaused(state) {
  return state.paused || Boolean(state.buffering);
}

export function isPauseWriteEcho(event, writes) {
  return typeof event.paused === "boolean" && writes.some(write =>
    write.player === event.player && event.at >= write.at && event.at <= write.until &&
    (event.interactionAt ?? -Infinity) < write.at &&
    // Applying playback can briefly emit the opposite state while it settles.
    (write.paused === undefined || write.paused === event.paused || event.at - write.at < 750));
}

export function positionAt(state, serverTime) {
  if (state.time === null || isPaused(state)) return state.time;
  const elapsed = Math.max(0, serverTime - state.recordedAt) / 1000;
  return state.time + elapsed * (state.rate ?? 1);
}

export function playbackActions(local, remote, position, toleranceMs, explicitSeek, now) {
  const paused = isPaused(remote);
  const target = position === null ? null : Math.min(position, local.duration);
  const actual = Number.isFinite(local.sampledAt) && Number.isFinite(now)
    ? positionAt({ ...local, recordedAt: local.sampledAt }, now)
    : local.time;
  const seek = target !== null && (explicitSeek ||
    ((!local.buffering || paused) && Math.abs(actual - target) * 1000 > toleranceMs));
  return {
    paused,
    seek: seek ? target : null,
    rate: remote.rate != null && local.rate != null &&
      Math.abs(remote.rate - local.rate) > 0.0001 ? remote.rate : null,
  };
}
