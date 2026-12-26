import type { DeckInput, Slide } from "../shared/model";

const slideTemplatesByUse = {
  mood: {
    name: "Stimmungsbild",
    slide: { type: "cloud", title: "Mit welchen Begriffen startet ihr heute?", maxWords: 3 },
  },
  topics: {
    name: "Themenauswahl",
    slide: { type: "choice", title: "Welche Themen sollen heute im Mittelpunkt stehen?",
      options: ["Grundlagen", "Praxisbeispiele", "Offene Fragen"], maxSelections: 2 },
  },
  expectations: {
    name: "Erwartungen sammeln",
    slide: { type: "open", title: "Was möchtet ihr aus dieser Runde mitnehmen?" },
  },
  understanding: {
    name: "Verständnis einschätzen",
    slide: { type: "scale", title: "Wie sicher fühlt ihr euch beim Thema?", min: 1, max: 5,
      minLabel: "Noch unsicher", maxLabel: "Sehr sicher", allowSkip: true,
      statements: ["Ich kann die Grundidee erklären.", "Ich kann ein eigenes Beispiel finden."] },
  },
  priorities: {
    name: "Nächste Schritte ordnen",
    slide: { type: "ranking", title: "Was sollten wir als Nächstes angehen?",
      options: ["Offene Fragen klären", "Ideen ausprobieren", "Aufgaben verteilen"] },
  },
  quiz: {
    name: "Wissen testen",
    slide: { type: "quiz", title: "Welche Einheit wird für elektrische Leistung verwendet?",
      options: ["Joule", "Watt", "Volt"], correctIndex: 1, seconds: 25 },
  },
  feedback: {
    name: "Rückblick",
    slide: { type: "open", title: "Was sollten wir beim nächsten Mal anders machen?" },
  },
  questions: {
    name: "Offene Fragen",
    slide: { type: "qa", title: "Welche Fragen sind noch offen?" },
  },
} satisfies Record<string, { name: string; slide: Slide }>;

export const slideTemplates = Object.values(slideTemplatesByUse);

export const presentationTemplates = [
  {
    id: "workshop",
    description: "Mit einem Stimmungsbild starten, Schwerpunkte bestimmen und Erwartungen sammeln.",
    deck: { title: "Workshop-Einstieg", slides: [
      slideTemplatesByUse.mood.slide, slideTemplatesByUse.topics.slide, slideTemplatesByUse.expectations.slide,
    ] },
  },
  {
    id: "learning",
    description: "Wissen abfragen, das eigene Verständnis einschätzen und offene Fragen besprechen.",
    deck: { title: "Lernstand und Quiz", slides: [
      { type: "quiz-lobby", title: "Gleich startet das Quiz" },
      slideTemplatesByUse.quiz.slide, slideTemplatesByUse.understanding.slide, slideTemplatesByUse.questions.slide,
    ] },
  },
  {
    id: "retrospective",
    description: "Eine Zusammenarbeit auswerten und gemeinsam die nächsten Schritte priorisieren.",
    deck: { title: "Team-Rückblick", slides: [
      slideTemplatesByUse.feedback.slide, slideTemplatesByUse.priorities.slide, slideTemplatesByUse.questions.slide,
    ] },
  },
] satisfies { id: string; description: string; deck: DeckInput }[];
