import { borutoBase } from "./borutobase/index.ts";
import { yummyAnime } from "./yummyanime/index.ts";

const sites = [borutoBase, yummyAnime];

export function siteFor(value: string | undefined) {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    return sites.find(site => site.matches(url));
  } catch {
    return undefined;
  }
}

export function eventSiteFor(url: string | undefined) {
  return url ? sites.find(site => site.matchesEventPage(url)) : undefined;
}

export function requireSite(url: string | undefined) {
  const site = siteFor(url);
  if (!site) {
    throw new Error(`Откройте страницу аниме на ${sites.map(item => item.name).join(" или ")} и запустите расширение из этой вкладки.`);
  }
  return site;
}

export function titleUrl(value: string | undefined) {
  requireSite(value);
  const url = new URL(value!);
  return url.origin + url.pathname.replace(/\/$/, "");
}
