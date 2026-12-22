import { useId, useState } from "react";
import { formFieldTexts, maxFormEmailLength, maxFormTextLength, normalizeFormAnswer,
  type FormField, type FormFieldValue } from "../shared/form-fields";
import type { AnswerValue, FormSlide, LiveState } from "../shared/model";
import { AnswerForm } from "./survey-polls";

function FieldInput({ field, value, change }: { field: FormField; value: FormFieldValue; change: (value: FormFieldValue) => void }) {
  const [touched, setTouched] = useState(false);
  const hint = useId();
  const label = <>{field.label} {field.required && <small className="muted">(Pflichtfeld)</small>}</>;
  if ("options" in field) {
    if (field.kind === "single") return <label><span>{label}</span>
      <select value={typeof value === "number" ? value : ""} required={field.required}
        onChange={(event) => change(event.target.value === "" ? null : Number(event.target.value))}>
        <option value="">Bitte auswählen</option>
        {field.options.map((option, index) => <option key={index} value={index}>{option}</option>)}
      </select>
    </label>;

    const selected = Array.isArray(value) ? value : [];
    return <fieldset className="guest-options form-multiple">
      <legend>{label}</legend>
      {field.options.map((option, index) => <label key={index} className={selected.includes(index) ? "checked" : undefined}>
        <input type="checkbox" checked={selected.includes(index)} onChange={(event) => change(event.target.checked
          ? [...selected, index] : selected.filter((item) => item !== index))} /> {option}
      </label>)}
    </fieldset>;
  }
  const inputValue = typeof value === "string" ? value : "";
  const invalidEmail = field.kind === "email" && touched && Boolean(inputValue.trim())
    && !normalizeFormAnswer([field], { fields: [inputValue] });
  return <label><span>{label}</span>
    <input type={field.kind} required={field.required} value={inputValue}
      maxLength={field.kind === "email" ? maxFormEmailLength : maxFormTextLength}
      min={field.kind === "date" ? "0001-01-01" : undefined} max={field.kind === "date" ? "9999-12-31" : undefined}
      autoComplete="off" aria-invalid={invalidEmail || undefined} aria-describedby={invalidEmail ? hint : undefined}
      onBlur={() => setTouched(true)} onChange={(event) => change(event.target.value)} />
    {invalidEmail && <span id={hint} className="field-note danger-text">Gib eine gültige E-Mail-Adresse ein.</span>}
  </label>;
}

export function FormAnswer({ slide, pending, send }: { slide: FormSlide; pending: boolean; send: (value: AnswerValue) => Promise<void> }) {
  const [values, setValues] = useState<FormFieldValue[]>(() => slide.fields.map(() => null));
  const answer = normalizeFormAnswer(slide.fields, { fields: values });

  return <AnswerForm value={answer} pending={pending} send={send} submitLabel="Formular absenden">
    <p className="field-note">Der Host kann deine Angaben einsehen.</p>
    {slide.fields.map((field, index) => <FieldInput key={index} field={field} value={values[index]}
      change={(value) => setValues((current) => current.map((item, position) => position === index ? value : item))} />)}
  </AnswerForm>;
}

export function FormResults({ slide, answers }: { slide: FormSlide; answers: NonNullable<LiveState["formAnswers"]> }) {
  return <div className="form-results">
    <p className="muted">{answers.length} {answers.length === 1 ? "Einsendung" : "Einsendungen"}</p>
    {answers.map(({ id, values }, index) => <details key={id}>
      <summary>Einsendung {index + 1}</summary>
      <dl>
        {slide.fields.map((field, position) => {
          const texts = formFieldTexts(field, values.fields[position]);
          return <div key={position}><dt>{field.label}</dt>
            <dd>{texts.length ? texts.join(" · ") : "Übersprungen"}</dd>
          </div>;
        })}
      </dl>
    </details>)}
  </div>;
}
