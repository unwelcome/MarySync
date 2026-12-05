export type Frame = chrome.webNavigation.GetAllFrameResultDetails;
export type Target = chrome.scripting.InjectionTarget;

export async function inject<Args extends unknown[], Result>(
  target: Target, func: (...args: Args) => Result, args: Args, world: "ISOLATED" | "MAIN" = "ISOLATED",
): Promise<Awaited<Result> | undefined> {
  const [result] = await chrome.scripting.executeScript({ target, func, args, world: world as chrome.scripting.ExecutionWorld });
  return result?.result as Awaited<Result> | undefined;
}

export async function activeFrames(tabId: number) {
  return ((await chrome.webNavigation.getAllFrames({ tabId })) ?? [])
    .filter(frame => frame.documentLifecycle === "active" && frame.url);
}

export function documentTarget(tabId: number, frame: Frame): Target {
  return { tabId, documentIds: [frame.documentId] };
}

export function isVideoHubFrame(url: string) {
  return /^https:\/\/player\.cdnvideohub\.com\/s2\/[^/]+\/frame(?:[/?#]|$)/.test(url);
}
