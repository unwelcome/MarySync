export interface Selection {
  season: string | null;
  episode: string | null;
  voice: string | null;
}

export interface Snapshot {
  url: string;
  player: string;
  selection: Selection;
  time: number | null;
  paused: boolean;
  rate?: number | null;
  buffering?: boolean;
  seekVersion?: number;
}

export interface PlayerEvent {
  player: string;
  at?: number;
  paused?: boolean;
  interactionAt?: number | null;
  interaction?: boolean;
  seek?: boolean;
  ended?: boolean;
  ready?: boolean;
  user?: boolean;
}

export const defaultServer = "https://marysync.4aik.tech";
