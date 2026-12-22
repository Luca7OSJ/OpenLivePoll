import type { CSSProperties } from "react";
import type { PresentationDesign } from "../shared/presentation-design";

interface PaletteStyle {
  label: string;
  background: string;
  ink: string;
  quiet: string;
  line: string;
  shade: string;
  accent: string;
}

export const paletteStyles = {
  classic: { label: "Klassisch", background: "#ffffff", ink: "#333333", quiet: "#606a78", line: "#8a949f", shade: "#f3f4f6", accent: "#2563eb" },
  coast: { label: "Küste", background: "#eefbf9", ink: "#142e31", quiet: "#3f5d60", line: "#6e8d8a", shade: "#d8efeb", accent: "#08675b" },
  paper: { label: "Pergament", background: "#fff8ed", ink: "#34251e", quiet: "#675244", line: "#9b806f", shade: "#f4e7d8", accent: "#9a3412" },
  night: { label: "Nachtblau", background: "#172339", ink: "#f5f8ff", quiet: "#bdc9dc", line: "#6b819f", shade: "#263752", accent: "#9dc8ff" },
} satisfies Record<PresentationDesign["palette"], PaletteStyle>;

const headingFonts = { sans: "var(--font-sans)", serif: "var(--font-serif)", mono: "var(--font-mono)" };
const primaryChoiceColors = ["#2563eb", "#0f766e", "#7c3aed", "#b45309", "#0369a1", "#be185d", "#4d7c0f", "#9f1239"];
const extraChoiceColors = [
  "#155e75", "#4338ca", "#a21caf", "#166534", "#854d0e", "#b91c1c", "#334155", "#115e59",
  "#9a3412", "#5b21b6", "#3f6212", "#1d4ed8", "#831843", "#1e40af", "#15803d", "#713f12",
  "#075985", "#374151", "#991b1b", "#3730a3", "#0e7490", "#6b21a8",
];
export const defaultChoiceColors = [...primaryChoiceColors, ...extraChoiceColors];
const lightAlternatives = [...primaryChoiceColors.slice(1), primaryChoiceColors[0], "#475569", "#78350f"];
const darkAlternatives = ["#5eead4", "#c4b5fd", "#fbbf24", "#67e8f9", "#f9a8d4", "#bef264", "#fda4af", "#93c5fd", "#fdba74", "#f8fafc"];

function channels(color: string) {
  return [1, 3, 5].map((offset) => Number.parseInt(color.slice(offset, offset + 2), 16));
}

function luminance(color: string) {
  const [red, green, blue] = channels(color).map((value) => {
    const channel = value / 255;
    return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4;
  });
  return red * .2126 + green * .7152 + blue * .0722;
}

function contrast(first: string, second: string) {
  const a = luminance(first) + .05;
  const b = luminance(second) + .05;
  return Math.max(a, b) / Math.min(a, b);
}

export function legibleAccent(accent: string, { background, ink, shade }: PaletteStyle) {
  const readable = (color: string) => contrast(color, background) >= 4.5 && contrast(color, shade) >= 4.5;
  if (readable(accent)) return accent;
  const original = channels(accent);
  const target = channels(ink);
  for (let step = 1; step <= 20; step++) {
    const mixed = "#" + original.map((value, i) => Math.round(value + (target[i] - value) * step / 20).toString(16).padStart(2, "0")).join("");
    if (readable(mixed)) return mixed;
  }
  return ink;
}

const extraChoicePalettes = Object.fromEntries(Object.entries(paletteStyles).map(([name, palette]) =>
  [name, extraChoiceColors.map((color) => legibleAccent(color, palette))],
));

function choiceColors(accent: string, paletteName: PresentationDesign["palette"]) {
  const [red, green, blue] = channels(accent);
  const dark = paletteName === "night";
  const alternatives = (dark ? darkAlternatives : lightAlternatives).filter((color) => color !== accent).map((color) => {
    const [r, g, b] = channels(color);
    return { color, distance: Math.hypot(r - red, g - green, b - blue) };
  });
  const distinct = alternatives.filter(({ distance }) => distance >= 50);
  const similar = alternatives.filter(({ distance }) => distance < 50);
  const primary = [...distinct, ...similar].slice(0, primaryChoiceColors.length - 1).map(({ color }) => color);
  const extra = extraChoicePalettes[paletteName];
  return Object.fromEntries([...primary, ...extra].map((color, index) => [`--choice-chart-${index + 2}`, color]));
}

export function presentationSurface(design?: PresentationDesign, slideAccent?: string) {
  const paletteName = design?.palette ?? "classic";
  if (paletteName === "classic" && !slideAccent && !design?.accent && (!design?.heading || design.heading === "sans")) return {};
  const palette = paletteStyles[paletteName];
  const accent = legibleAccent(slideAccent ?? design?.accent ?? palette.accent, palette);
  const onAccent = contrast(accent, "#ffffff") >= contrast(accent, "#000000") ? "#ffffff" : "#000000";
  const dark = paletteName === "night";
  const style = {
    ...choiceColors(accent, paletteName),
    "--background": palette.background,
    "--card": palette.background,
    "--foreground": palette.ink,
    "--muted-foreground": palette.quiet,
    "--secondary-foreground": palette.ink,
    "--secondary": palette.shade,
    "--muted": palette.shade,
    "--accent": palette.shade,
    "--accent-foreground": palette.ink,
    "--border": palette.line,
    "--input": palette.line,
    "--ring": accent,
    "--link": accent,
    "--primary": accent,
    "--primary-foreground": onAccent,
    "--action": accent,
    "--action-hover": `color-mix(in srgb, ${accent}, ${onAccent === "#ffffff" ? "black" : "white"} 10%)`,
    "--chart-1": accent,
    "--chart-2": accent,
    "--chart-3": accent,
    "--choice-chart-accent": accent,
    "--presentation-heading": headingFonts[design?.heading ?? "sans"],
    colorScheme: dark ? "dark" : "light",
  } as CSSProperties;
  return { "data-presentation-design": paletteName, style };
}
