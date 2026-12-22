import { useEffect, useState } from "react";
import type { LiveSlide, LiveState } from "../shared/model";

type AnswerDraft = Pick<LiveState, "openAnswerCount" | "ownCloudWords"> & {
  slide: LiveSlide;
  index: number;
  round: number;
  ticket: NonNullable<LiveState["answerTicket"]>;
};

export function useGuestAnswerDraft(current: LiveState | undefined, received: number | undefined) {
  const [draft, setDraft] = useState<AnswerDraft>();
  const [feedback, setFeedback] = useState<{ index: number; text: string }>();
  const finishing = draft && current?.index !== draft.index ? current?.finishingAnswers?.find(({ index, round, visit }) =>
    index === draft.index && round === draft.round && visit === draft.ticket.visit) : undefined;
  const until = finishing?.until;
  const serverTime = current?.serverTime;
  const activeIndex = current?.index;

  useEffect(() => {
    if (!until || !serverTime || activeIndex === undefined || received === undefined) return;
    const remaining = Date.parse(until) - Date.parse(serverTime) - Math.max(0, Date.now() - received);
    const timer = setTimeout(() => {
      setDraft(undefined);
      setFeedback({ index: activeIndex, text: "Die Antwortzeit für die vorige Frage ist abgelaufen." });
    }, Math.max(0, remaining));
    return () => clearTimeout(timer);
  }, [until, serverTime, received, activeIndex]);

  if (draft && current && !finishing) {
    const { slide, index, answerTicket } = current;
    if (index !== draft.index || (current.answerRound ?? 0) !== draft.round || !slide || !answerTicket) {
      setDraft(undefined);
    } else if (answerTicket.token !== draft.ticket.token || slide.title !== draft.slide.title ||
      slide.participantInfo !== draft.slide.participantInfo) {
      setDraft({ ...draft, slide, ticket: answerTicket, openAnswerCount: current.openAnswerCount, ownCloudWords: current.ownCloudWords });
    }
  }

  function remember() {
    if (until || !current?.slide || !current.answerTicket) return;
    const { index, slide, answerTicket: ticket, openAnswerCount, ownCloudWords } = current;
    setFeedback(undefined);
    setDraft((previous) => previous?.index === index && previous.ticket.token === ticket.token ? previous
      : { slide, index, round: current.answerRound ?? 0, ticket, openAnswerCount, ownCloudWords });
  }

  function follow() {
    setDraft(undefined);
    setFeedback(undefined);
  }

  function submitted() {
    setDraft(undefined);
    if (until && activeIndex !== undefined) setFeedback({ index: activeIndex, text: "Antwort für die vorige Frage gespeichert." });
  }

  const stage = current && draft && until ? {
    ...current, slide: draft.slide, index: draft.index, answerRound: draft.round, answerTicket: draft.ticket,
    deadline: until, submitted: false, openAnswerCount: draft.openAnswerCount, ownCloudWords: draft.ownCloudWords,
    acceptsAnswers: true, revealed: false, choiceSolutionRevealed: undefined,
    results: undefined, ownPin: undefined, answerCorrect: undefined, reactionOptions: undefined, responseVoting: undefined, responseVoteResults: undefined,
  } : current;

  const notice = feedback && feedback.index === activeIndex ? feedback.text : undefined;
  return { stage, finishing: Boolean(until), notice, remember, follow, submitted };
}
