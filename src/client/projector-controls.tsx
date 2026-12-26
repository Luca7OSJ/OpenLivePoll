import { useEffect, useRef } from "react";
import { IconAdjustmentsHorizontal, IconArrowLeft, IconArrowRight, IconEye, IconEyeOff, IconPlayerPlay, IconQrcode } from "@tabler/icons-react";
import { isQuiz, showsResults, type LiveState } from "../shared/model";

type ProjectorCommand = "next" | "previous" | "start-quiz" | "reveal" | "hide" | "show-instructions" | "hide-instructions";

export function ProjectorControls({ state, pending, control }: {
  state: LiveState; pending: boolean; control: (name: ProjectorCommand) => void;
}) {
  const menu = useRef<HTMLDetailsElement>(null);
  const showResults = showsResults(state.slide?.type) && !state.resultsPrivate;
  const quizReady = isQuiz(state.slide?.type) && !state.deadline;
  const instructions = state.slide && state.slide.type !== "instructions";

  useEffect(() => {
    function dismiss(event: PointerEvent) {
      const element = menu.current;
      if (element?.open && event.target instanceof Node && !element.contains(event.target)) element.open = false;
    }

    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, []);

  function close() {
    if (!menu.current) return;
    menu.current.open = false;
    menu.current.querySelector("summary")?.focus();
  }

  function activate(command: ProjectorCommand) {
    close();
    control(command);
  }

  return <details ref={menu} className="card-menu projector-controls"
    onBlur={(event) => {
      if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
    }}
    onKeyDown={(event) => {
      if (event.key !== "Escape" || !event.currentTarget.open) return;
      event.preventDefault();
      event.stopPropagation();
      close();
    }}>
    <summary className="button quiet small"><IconAdjustmentsHorizontal size={17} aria-hidden="true" /> Steuerung</summary>
    <div className="menu-popover" role="group" aria-label="Beamersteuerung">
      {state.canGoPrevious && <button type="button" disabled={pending} aria-keyshortcuts="ArrowLeft" onClick={() => activate("previous")}>
        <IconArrowLeft size={17} aria-hidden="true" /> Vorherige Folie
      </button>}
      {state.canGoNext && <button type="button" disabled={pending} aria-keyshortcuts="ArrowRight" onClick={() => activate("next")}>
        <IconArrowRight size={17} aria-hidden="true" /> {state.phase === "lobby" ? "Erste Folie öffnen" : state.slide?.type === "quiz-lobby" ? "Quiz starten" : "Nächste Folie"}
      </button>}
      {quizReady && <button type="button" disabled={pending} aria-keyshortcuts="Enter" onClick={() => activate("start-quiz")}>
        <IconPlayerPlay size={17} aria-hidden="true" /> Quizfrage starten
      </button>}
      {showResults && !quizReady && <button type="button" disabled={pending} aria-keyshortcuts="H"
        onClick={() => activate(state.revealed ? "hide" : "reveal")}>
        {state.revealed ? <IconEyeOff size={17} aria-hidden="true" /> : <IconEye size={17} aria-hidden="true" />}
        {state.revealed ? "Ergebnisse ausblenden" : state.slide?.type === "guess" ? "Lösung freigeben" : "Ergebnisse freigeben"}
      </button>}
      {instructions && <button type="button" disabled={pending} aria-keyshortcuts="I"
        onClick={() => activate(state.showInstructions ? "hide-instructions" : "show-instructions")}>
        <IconQrcode size={17} aria-hidden="true" /> {state.showInstructions ? "Teilnahmehinweise ausblenden" : "Teilnahmehinweise zeigen"}
      </button>}
    </div>
  </details>;
}
