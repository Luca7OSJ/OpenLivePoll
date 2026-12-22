import { z } from "zod";

export const maxFormFields = 4;
export const maxFormOptions = 8;
export const maxFormLabelLength = 100;
export const maxFormTextLength = 200;
export const maxFormEmailLength = 254;

export function formFieldsSchema(draft: boolean) {
  const label = draft ? z.string().max(maxFormLabelLength) : z.string().trim().min(1).max(maxFormLabelLength);
  const base = { label, required: z.boolean() };
  const options = z.array(label).min(2).max(maxFormOptions)
    .refine((items) => draft || new Set(items.map((item) => item.normalize("NFC").toLocaleLowerCase("de"))).size === items.length);

  return z.array(z.discriminatedUnion("kind", [
    z.object({ ...base, kind: z.enum(["text", "email", "date"]) }),
    z.object({ ...base, kind: z.enum(["single", "multiple"]), options }),
  ])).min(1).max(maxFormFields);
}

export type FormField = z.infer<ReturnType<typeof formFieldsSchema>>[number];

const optionIndex = z.number().int().min(0).max(maxFormOptions - 1);
export const formAnswerSchema = z.object({
  fields: z.array(z.union([z.string().max(maxFormEmailLength), optionIndex, z.array(optionIndex).max(maxFormOptions), z.null()]))
    .min(1).max(maxFormFields),
});
export type FormAnswerValue = z.infer<typeof formAnswerSchema>;
export type FormFieldValue = FormAnswerValue["fields"][number];

const email = z.email();
const date = z.iso.date();

function normalizeField(field: FormField, value: FormFieldValue): FormFieldValue | undefined {
  const empty = value === null || (typeof value === "string" && !value.trim()) || (Array.isArray(value) && !value.length);
  if (empty) return field.required ? undefined : null;
  if (field.kind === "single") return typeof value === "number" && value < field.options.length ? value : undefined;
  if (field.kind === "multiple") {
    if (!Array.isArray(value) || new Set(value).size !== value.length || value.some((index) => index >= field.options.length)) return;
    return [...value].sort((a, b) => a - b);
  }
  if (typeof value !== "string") return;
  const text = value.trim();
  if (field.kind === "email") return email.safeParse(text).data;
  if (field.kind === "date") return text.startsWith("0000-") ? undefined : date.safeParse(text).data;
  return text.length <= maxFormTextLength ? text : undefined;
}

export function normalizeFormAnswer(fields: readonly FormField[], input: unknown): FormAnswerValue | undefined {
  const parsed = formAnswerSchema.safeParse(input);
  if (!parsed.success || parsed.data.fields.length !== fields.length) return;
  const values: FormFieldValue[] = [];
  for (const [index, field] of fields.entries()) {
    const value = normalizeField(field, parsed.data.fields[index]);
    if (value === undefined) return;
    values.push(value);
  }
  if (values.every((value) => value === null)) return;
  return { fields: values };
}

export function readFormAnswer(fields: readonly FormField[], body: string | null) {
  if (body === null) return;
  try {
    return normalizeFormAnswer(fields, JSON.parse(body));
  } catch {
    return undefined;
  }
}

export function formFieldTexts(field: FormField, value: FormFieldValue): string[] {
  if (typeof value === "string") return [value];
  if (!("options" in field) || value === null) return [];
  return (Array.isArray(value) ? value : [value]).map((index) => field.options[index]);
}
