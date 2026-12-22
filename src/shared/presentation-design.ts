import { z } from "zod";

export const presentationPalettes = ["classic", "coast", "paper", "night"] as const;
export const presentationFonts = ["sans", "serif", "mono"] as const;
export const hexColorSchema = z.string().regex(/^#[0-9a-f]{6}$/iu).transform((value) => value.toLowerCase());

export const presentationDesignSchema = z.object({
  palette: z.enum(presentationPalettes),
  accent: hexColorSchema.optional(),
  heading: z.enum(presentationFonts).optional(),
});

export type PresentationDesign = z.infer<typeof presentationDesignSchema>;
