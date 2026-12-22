import { inTarget, type GridResult, type GridSlide, type GuessResult, type GuessSlide, type NumericAnswer, type PinResult, type PinSlide, type PointsResult, type PointsSlide, type RankingResult, type RankingSlide, type ScaleResult, type ScaleSlide } from "./model";

export function summarizeScale(slide: ScaleSlide, submissions: NumericAnswer[]): ScaleResult[] {
  return slide.statements.map((_, index) => {
    const counts = Array<number>(slide.max - slide.min + 1).fill(0);
    let skipped = 0;
    let rated = 0;
    let sum = 0;
    for (const submission of submissions) {
      const score = submission[index];
      if (score === null) skipped++;
      else if (score >= slide.min && score <= slide.max) {
        counts[score - slide.min]++;
        sum += score;
        rated++;
      }
    }
    return { counts, average: rated ? sum / rated : null, rated, skipped };
  });
}

export function summarizeRanking(slide: RankingSlide, submissions: NumericAnswer[]): RankingResult[] {
  const size = slide.options.length;
  const rows: RankingResult[] = slide.options.map((_, option) => ({
    option, place: null, points: 0, counts: Array<number>(size).fill(0),
  }));
  for (const submission of submissions) {
    submission.forEach((option, position) => {
      const row = option === null ? undefined : rows[option];
      if (!row || position >= size) return;
      row.points += size - position;
      row.counts[position]++;
    });
  }
  rows.sort((a, b) => b.points - a.points || a.option - b.option);
  let place = 0;
  rows.forEach((row, i) => {
    if (i === 0 || row.points !== rows[i - 1].points) place = i + 1;
    if (row.points > 0) row.place = place;
  });
  return rows;
}

export function summarizePoints(slide: PointsSlide, submissions: NumericAnswer[]): PointsResult[] {
  const totals = slide.options.map((_, option) => ({ option, points: 0, voters: 0 }));
  for (const submission of submissions) {
    totals.forEach((row) => {
      const points = submission[row.option] ?? 0;
      row.points += points;
      if (points > 0) row.voters++;
    });
  }
  return totals.sort((a, b) => b.points - a.points || a.option - b.option);
}

export function summarizeGrid(slide: GridSlide, submissions: NumericAnswer[]): GridResult[] {
  return slide.options.map((_, option) => {
    let skipped = 0;
    let rated = 0;
    let xSum = 0;
    let ySum = 0;
    const positions = new Map<string, GridResult["positions"][number]>();
    for (const submission of submissions) {
      const x = submission[option * 2];
      const y = submission[option * 2 + 1];
      if (x === null && y === null) {
        skipped++;
      } else if (typeof x === "number" && typeof y === "number") {
        rated++;
        xSum += x;
        ySum += y;
        const key = `${x},${y}`;
        const current = positions.get(key);
        if (current) current.count++;
        else positions.set(key, { x, y, count: 1 });
      }
    }
    return {
      average: rated ? { x: xSum / rated, y: ySum / rated } : null,
      rated, skipped, positions: [...positions.values()].sort((a, b) => a.x - b.x || a.y - b.y),
    };
  });
}

export function withinTolerance(slide: GuessSlide, value: number) {
  if (slide.solution === undefined) return false;
  // Compare integer hundredths so decimal guesses also match at the exact tolerance boundary.
  return Math.abs(Math.round(value * 100) - Math.round(slide.solution * 100)) <= Math.round((slide.tolerance ?? 0) * 100);
}

export function summarizeGuess(slide: GuessSlide, submissions: NumericAnswer[]): GuessResult {
  let matched = 0;
  const counts = new Map<number, number>();
  for (const [value] of submissions) {
    if (value === null || value === undefined) continue;
    counts.set(value, (counts.get(value) ?? 0) + 1);
    if (withinTolerance(slide, value)) matched++;
  }
  const values = Array.from(counts, ([value, count]) => ({ value, count })).sort((a, b) => a.value - b.value);
  return { values, matched };
}

export function summarizePins(slide: PinSlide, submissions: NumericAnswer[]): PinResult {
  const positions = new Map<string, PinResult["positions"][number]>();
  let matched = 0;
  for (const [x, y] of submissions) {
    if (typeof x !== "number" || typeof y !== "number") continue;
    const key = `${x},${y}`;
    const existing = positions.get(key);
    if (existing) existing.count++;
    else positions.set(key, { x, y, count: 1 });
    if (inTarget({ x, y }, slide.target)) matched++;
  }
  return { positions: [...positions.values()].sort((a, b) => a.x - b.x || a.y - b.y), matched: slide.target ? matched : undefined };
}
