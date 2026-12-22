export const maxVideoUrlLength = 1000;

const youtubePlayer = "https://www.youtube-nocookie.com";
const vimeoPlayer = "https://player.vimeo.com";
const drive = "https://drive.google.com";
const panoptoCloudDomains = ["hosted.panopto.com", "cloud.panopto.eu", "ca.panopto.com", "au.panopto.com", "jp.panopto.com", "ap.panopto.com"];

export const videoFrameSources = [youtubePlayer, vimeoPlayer, drive, ...panoptoCloudDomains.map((domain) => `https://*.${domain}`)];

export interface VideoSource {
  provider: "YouTube" | "Vimeo" | "Google Drive" | "Panopto";
  watchUrl: string;
  embedUrl: string;
}

function findStart(value: string | null) {
  if (!value) return;
  if (/^\d{1,9}$/u.test(value)) return Number(value);
  const parts = /^(?:(\d{1,5})h)?(?:(\d{1,5})m)?(?:(\d{1,5})s)?$/u.exec(value);
  if (parts) return Number(parts[1] ?? 0) * 3600 + Number(parts[2] ?? 0) * 60 + Number(parts[3] ?? 0);
}

function youtubeVideo(url: URL): VideoSource | undefined {
  const id = url.hostname === "youtu.be" ? /^\/([\w-]{11})\/?$/u.exec(url.pathname)?.[1]
    : url.pathname === "/watch" ? url.searchParams.get("v")
    : /^\/(?:embed|shorts|live)\/([\w-]{11})\/?$/u.exec(url.pathname)?.[1];
  if (!id || !/^[\w-]{11}$/u.test(id)) return;
  const start = findStart(url.searchParams.get("t") ?? url.searchParams.get("start"));
  const watch = new URL("https://www.youtube.com/watch");
  watch.searchParams.set("v", id);
  const embed = new URL(`/embed/${id}`, youtubePlayer);
  embed.searchParams.set("playsinline", "1");
  if (start) {
    watch.searchParams.set("t", String(start));
    embed.searchParams.set("start", String(start));
  }
  return { provider: "YouTube", watchUrl: watch.href, embedUrl: embed.href };
}

function vimeoVideo(url: URL): VideoSource | undefined {
  const match = url.hostname === "player.vimeo.com"
    ? /^\/video\/(\d{1,15})\/?$/u.exec(url.pathname)
    : /^\/(?:channels\/[\w-]+\/|groups\/[\w-]+\/videos\/|showcase\/\d+\/video\/)?(\d{1,15})(?:\/([a-f0-9]{10}))?\/?$/iu.exec(url.pathname);
  if (!match) return;
  const [, id, pathHash] = match;
  const hash = pathHash ?? url.searchParams.get("h");
  if (hash !== null && !/^[a-f0-9]{10}$/iu.test(hash)) return;
  const watch = new URL(`https://vimeo.com/${id}${hash ? `/${hash}` : ""}`);
  const embed = new URL(`/video/${id}`, vimeoPlayer);
  if (hash) embed.searchParams.set("h", hash);
  embed.searchParams.set("dnt", "1");
  const start = findStart(/^#t=(.*)$/u.exec(url.hash)?.[1] ?? null);
  if (start) {
    watch.hash = `t=${start}s`;
    embed.hash = watch.hash;
  }
  return { provider: "Vimeo", watchUrl: watch.href, embedUrl: embed.href };
}

function driveVideo(url: URL): VideoSource | undefined {
  const id = url.pathname === "/open" ? url.searchParams.get("id")
    : /^\/file\/(?:u\/\d+\/)?d\/([\w-]{10,120})(?:\/(?:view|preview))?\/?$/u.exec(url.pathname)?.[1];
  if (!id || !/^[\w-]{10,120}$/u.test(id)) return;
  const key = url.searchParams.get("resourcekey");
  if (key !== null && !/^[\w-]{1,120}$/u.test(key)) return;
  const watch = new URL(`/file/d/${id}/view`, drive);
  const embed = new URL(`/file/d/${id}/preview`, drive);
  if (key) {
    watch.searchParams.set("resourcekey", key);
    embed.searchParams.set("resourcekey", key);
  }
  return { provider: "Google Drive", watchUrl: watch.href, embedUrl: embed.href };
}

function panoptoVideo(url: URL): VideoSource | undefined {
  if (!/^\/Panopto\/Pages\/(?:Viewer|Embed)\.aspx$/iu.test(url.pathname)) return;
  const id = url.searchParams.get("id");
  if (!id || !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/iu.test(id)) return;
  const watch = new URL("/Panopto/Pages/Viewer.aspx", url.origin);
  const embed = new URL("/Panopto/Pages/Embed.aspx", url.origin);
  watch.searchParams.set("id", id);
  embed.searchParams.set("id", id);
  const start = findStart(url.searchParams.get("start"));
  if (start) {
    watch.searchParams.set("start", String(start));
    embed.searchParams.set("start", String(start));
  }
  return { provider: "Panopto", watchUrl: watch.href, embedUrl: embed.href };
}

export function readVideoUrl(input: string): VideoSource | undefined {
  if (input.length > maxVideoUrlLength) return;
  let url: URL;
  try { url = new URL(input); }
  catch { return; }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return;
  const host = url.hostname;
  if (["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be", "www.youtube-nocookie.com", "youtube-nocookie.com"].includes(host)) {
    return youtubeVideo(url);
  }
  if (["vimeo.com", "www.vimeo.com", "player.vimeo.com"].includes(host)) return vimeoVideo(url);
  if (url.origin === drive) return driveVideo(url);
  if (panoptoCloudDomains.some((domain) => host.endsWith(`.${domain}`))) return panoptoVideo(url);
}
