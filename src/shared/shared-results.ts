import type { LiveSlide, LiveState, SlideType } from "./model";

export interface SharedResultSlide {
  index: number;
  title: string;
  type: SlideType;
}

export interface ResultShareSettings {
  slides: (SharedResultSlide & { suggested?: boolean })[];
  link: { token: string; indices: number[] } | null;
}

export interface ResultSlideContent extends Pick<LiveState, "index" | "results" | "comparison" | "revealed" | "choiceSolutionRevealed" | "reactionTotals" | "leaderboard"> {
  slide: LiveSlide;
  questions?: { id: string; body: string; votes: number; answered: boolean }[];
}

export interface SharedResultPage extends ResultSlideContent, Pick<LiveState, "design"> {
  title: string;
  slides: SharedResultSlide[];
}

export interface ResultPrintReport extends Pick<LiveState, "design"> {
  title: string;
  finishedAt?: string;
  slides: (ResultSlideContent & { privateSlide?: boolean; reserve?: boolean; formTotal?: number })[];
}
