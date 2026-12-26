import type { RefObject } from "react";
import type { LiveSettings } from "../shared/model";
import { QuizMusicSettings } from "./quiz-music";
import { ReactionSettings } from "./reactions";
import { TextFilterSettings } from "./text-filter-settings";

export function LiveSettingsPanel({ id, hidden, settings, paceSelect, showTextFilter, textFilterPanel, change }: {
  id: string;
  hidden: boolean;
  settings: LiveSettings;
  paceSelect: RefObject<HTMLSelectElement | null>;
  showTextFilter: boolean;
  textFilterPanel: RefObject<HTMLDetailsElement | null>;
  change: (patch: Partial<LiveSettings>) => void;
}) {
  return <section id={id} className="presentation-settings" aria-label="Live-Einstellungen der Präsentation" hidden={hidden}>
    <div className="settings-fields">
      <label>Teilnahmetempo
        <select ref={paceSelect} value={settings.pace ?? "host"}
          onChange={(event) => change({ pace: event.target.value as LiveSettings["pace"] })}>
          <option value="host">Vom Host gesteuert</option>
          <option value="survey">Im eigenen Tempo</option>
        </select>
      </label>
      <label>Publikumsfragen
        <select value={settings.questions}
          onChange={(event) => change({ questions: event.target.value as LiveSettings["questions"] })}>
          <option value="always">Während der gesamten Präsentation</option>
          <option value="slides">Nur auf Q&amp;A-Folien</option>
          <option value="off">Ausgeschaltet</option>
        </select>
      </label>
      <label>Ergebnisse auf dem Beamer
        <select value={settings.results}
          onChange={(event) => change({ results: event.target.value as LiveSettings["results"] })}>
          <option value="manual">Manuell freigeben</option>
          <option value="live">Während der Abstimmung anzeigen</option>
        </select>
      </label>
    </div>
    <div className="session-options">
      <label className="inline-check">
        <input type="checkbox" checked={settings.resultsOnDevices === true}
          onChange={(event) => change({ resultsOnDevices: event.target.checked })} />
        Freigegebene Ergebnisse nach eigener Antwort auf Teilnehmergeräten anzeigen
      </label>
      <label className="inline-check">
        <input type="checkbox" checked={settings.moderateQuestions} disabled={settings.questions === "off"}
          onChange={(event) => change({ moderateQuestions: event.target.checked })} />
        Fragen vor dem Veröffentlichen prüfen
      </label>
      <label className="inline-check">
        <input type="checkbox" checked={settings.participantNames === true}
          onChange={(event) => change({ participantNames: event.target.checked || undefined })} />
        Namen der Teilnehmenden abfragen
      </label>
      {settings.participantNames && <p className="field-note">Vor der ersten Antwort ist ein Name nötig. Du siehst ihn nach der Sitzung bei allen Antworten. Teilnehmende werden darauf hingewiesen. Geteilte Ergebnisse zeigen keine Namen.</p>}
      {settings.pace === "survey" && <label className="inline-check">
        <input type="checkbox" checked={settings.sharedDevice === true}
          onChange={(event) => change({ sharedDevice: event.target.checked })} />
        Mehrere Personen pro Gerät
      </label>}
    </div>
    {settings.pace !== "survey" && <QuizMusicSettings music={settings.quizMusic} change={(quizMusic) => change({ quizMusic })} />}
    <ReactionSettings selected={settings.reactions} change={(reactions) => change({ reactions })} />
    {showTextFilter && <TextFilterSettings selected={settings.textFilter} panelRef={textFilterPanel}
      change={(textFilter) => change({ textFilter })} />}
  </section>;
}
