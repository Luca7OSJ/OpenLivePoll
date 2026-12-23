import { useEffect, useEffectEvent, useRef, useState } from "react";
import { IconUpload, IconVolume, IconVolumeOff } from "@tabler/icons-react";
import { maxAudioNameLength, maxAudioUploadBytes, quizMusicUrl, quizTrackIds, quizTrackLicense, quizTracks, type QuizMusic, type QuizTrackId } from "../shared/quiz-music";
import { message, uploadAudio } from "./api";
import { ErrorText } from "./ui";

export function QuizMusicSettings({ music, change }: { music?: QuizMusic; change: (music?: QuizMusic) => void }) {
  const picker = useRef<HTMLInputElement>(null);
  const request = useRef<AbortController>(undefined);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => () => request.current?.abort(), []);

  async function upload(file: File) {
    if (file.size > maxAudioUploadBytes) {
      setError("Die Musikdatei darf höchstens 10 MB groß sein.");
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setUploading(true);
    setError("");
    try {
      const { id } = await uploadAudio(file, controller.signal);
      if (controller.signal.aborted) return;
      const name = file.name.replace(/\.[^.]+$/u, "").trim().slice(0, maxAudioNameLength).trim();
      change({ source: "upload", audioId: id, name: name || "Eigene Musik" });
    } catch (failure) {
      if (!controller.signal.aborted) setError(message(failure));
    } finally {
      if (!controller.signal.aborted) setUploading(false);
    }
  }

  return <fieldset className="quiz-music">
    <legend>Musik für Quizfragen</legend>
    <div className="quiz-music-choice">
      <select aria-label="Musik für Quizfragen" disabled={uploading} value={!music ? "" : music.source === "track" ? music.track : "upload"}
        onChange={(event) => {
          const { value } = event.target;
          setError("");
          if (value !== "upload") change(value ? { source: "track", track: value as QuizTrackId } : undefined);
        }}>
        <option value="">Ohne Musik</option>
        {quizTrackIds.map((id) => <option value={id} key={id}>{quizTracks[id].title} ({quizTracks[id].mood})</option>)}
        {music?.source === "upload" && <option value="upload">Eigene Datei: {music.name}</option>}
      </select>
      <button type="button" className="button outline small" disabled={uploading} onClick={() => picker.current?.click()}>
        <IconUpload size={16} aria-hidden="true" /> {uploading ? "Musik wird hochgeladen …" : "Eigene Musik hochladen"}
      </button>
      <input ref={picker} type="file" hidden aria-label="Musikdatei" accept=".mp3,.m4a,.ogg,.wav,audio/mpeg,audio/mp4,audio/ogg,audio/wav"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void upload(file);
        }} />
      {music && <audio key={quizMusicUrl(music)} src={quizMusicUrl(music)} controls preload="none" aria-label="Musik anhören" />}
    </div>
    <ErrorText>{error}</ErrorText>
    {music?.source === "track" && <p className="field-note">„{quizTracks[music.track].title}“ von {quizTrackLicense.author},
      frei nutzbar unter <a href={quizTrackLicense.url} target="_blank" rel="noopener noreferrer">{quizTrackLicense.name}</a>.</p>}
    <p className="field-note">Die Musik läuft in der Beameransicht, solange eine Quizfrage offen ist.
      {" "}Eigene Dateien: MP3, M4A, OGG oder WAV bis 10 MB. Lade nur Musik hoch, die du öffentlich abspielen darfst.</p>
  </fieldset>;
}

const playbackVolume = .6;
const fadeMs = 700;

/** Loops the music while a quiz question is open. `endsIn` stops it on time even if the connection drops. */
export function ProjectorMusic({ music, question, endsIn }: { music: QuizMusic; question?: string; endsIn?: number }) {
  const player = useRef<HTMLAudioElement>(null);
  const fading = useRef<ReturnType<typeof setInterval>>(undefined);
  const [muted, setMuted] = useState(false);
  // Browsers only play sound in a tab after someone has clicked or typed in it.
  const [blocked, setBlocked] = useState(() => navigator.userActivation?.hasBeenActive !== true);
  const remaining = useEffectEvent(() => endsIn);

  function fadeOut(audio: HTMLAudioElement) {
    clearInterval(fading.current);
    const timer = setInterval(() => {
      const volume = audio.volume - playbackVolume * 50 / fadeMs;
      if (volume > 0) { audio.volume = volume; return; }
      clearInterval(timer);
      audio.pause();
    }, 50);
    fading.current = timer;
  }

  useEffect(() => {
    const audio = player.current;
    if (!audio || !question || muted) return;
    clearInterval(fading.current);
    audio.volume = playbackVolume;
    audio.currentTime = 0;
    audio.play().then(() => setBlocked(false), (failure) => {
      if (failure instanceof DOMException && failure.name === "NotAllowedError") setBlocked(true);
    });
    const ends = remaining();
    const timeout = ends === undefined ? undefined : setTimeout(() => fadeOut(audio), Math.max(0, ends));
    return () => { clearTimeout(timeout); fadeOut(audio); };
  }, [question, muted]);

  const unlock = useEffectEvent(() => {
    const audio = player.current;
    if (!audio) return;
    const audible = Boolean(question) && !muted;
    audio.volume = audible ? playbackVolume : 0;
    audio.play().then(() => {
      if (!audible) audio.pause();
      setBlocked(false);
    }, () => {});
  });
  useEffect(() => {
    if (!blocked) return;
    const listen = () => unlock();
    document.addEventListener("click", listen);
    document.addEventListener("keydown", listen);
    return () => {
      document.removeEventListener("click", listen);
      document.removeEventListener("keydown", listen);
    };
  }, [blocked]);

  return <>
    <audio ref={player} src={quizMusicUrl(music)} loop preload="auto" />
    {blocked ? <button type="button" className="button primary small"><IconVolume size={17} aria-hidden="true" /> Musik aktivieren</button>
      : <button type="button" className="button quiet small" aria-pressed={!muted} onClick={() => setMuted(!muted)}>
        {muted ? <IconVolumeOff size={17} aria-hidden="true" /> : <IconVolume size={17} aria-hidden="true" />} Musik
      </button>}
  </>;
}
