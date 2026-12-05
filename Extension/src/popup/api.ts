import type { Commands } from "../shared/messages.ts";

export async function request<K extends keyof Commands>(
  tabId: number, command: K, value: Commands[K][0], player: string | null = null,
): Promise<Commands[K][1]> {
  const response = await chrome.runtime.sendMessage({ tabId, command, value, player });
  if (response?.error) throw new Error(response.error);
  return response.result;
}
