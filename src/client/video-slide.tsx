import { useId, useState } from "react";
import { IconExternalLink, IconPlayerPlay } from "@tabler/icons-react";
import type { VideoSlide } from "../shared/model";
import { maxVideoUrlLength, readVideoUrl, type VideoSource } from "../shared/video";

function VideoPlayer({ source, title }: { source: VideoSource; title: string }) {
  const [loaded, setLoaded] = useState(false);

  return <div className="video-player">
    {loaded ? <iframe className="video-frame" title={title.trim() || `Video von ${source.provider}`} src={source.embedUrl}
      sandbox="allow-scripts allow-same-origin allow-presentation" referrerPolicy="origin"
      allow="encrypted-media; fullscreen; picture-in-picture" allowFullScreen /> :
      <div className="video-placeholder">
        <button type="button" className="button outline" onClick={() => setLoaded(true)}>
          <IconPlayerPlay size={18} aria-hidden="true" /> Video von {source.provider} laden
        </button>
        <p>Beim Laden wird eine Verbindung zu {source.provider} hergestellt.</p>
      </div>}
    <a className="video-source-link" href={source.watchUrl} target="_blank" rel="noopener noreferrer">
      Bei {source.provider} öffnen <IconExternalLink size={15} aria-hidden="true" />
    </a>
  </div>;
}

export function SlideVideo({ videoUrl, title }: { videoUrl?: string; title: string }) {
  const source = videoUrl ? readVideoUrl(videoUrl) : undefined;
  return source ? <VideoPlayer key={source.embedUrl} source={source} title={title} /> : null;
}

export function VideoAuthoring({ slide, change }: { slide: VideoSlide; change: (slide: VideoSlide) => void }) {
  const hint = useId();
  const source = readVideoUrl(slide.videoUrl);
  return <>
    <div>
      <label>Videolink
        <input type="url" maxLength={maxVideoUrlLength} autoComplete="off" placeholder="https://" aria-describedby={source ? undefined : hint}
          value={slide.videoUrl} onChange={(event) => change({ ...slide, videoUrl: event.target.value })} />
      </label>
      {!source && <p id={hint} className="field-note">Füge einen HTTPS-Link von YouTube, Vimeo, Google Drive oder Panopto ein.</p>}
    </div>
    {source && <VideoPlayer key={source.embedUrl} source={source} title={slide.title} />}
  </>;
}

export function VideoAudienceNote() {
  return <p>Das Video wird in der Beameransicht gezeigt.</p>;
}
