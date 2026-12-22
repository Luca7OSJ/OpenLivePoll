import { useEffect, useRef } from "react";
import { IconPlus, IconTrash } from "@tabler/icons-react";
import { maxFormFields, maxFormLabelLength, maxFormOptions, type FormField } from "../shared/form-fields";
import type { FormSlide } from "../shared/model";

const fieldTypes = {
  text: "Kurztext",
  email: "E-Mail",
  date: "Datum",
  single: "Einfachauswahl",
  multiple: "Mehrfachauswahl",
} satisfies Record<FormField["kind"], string>;

export function newFormField(): FormField {
  return { kind: "text", label: "", required: true };
}

function changeFieldType(field: FormField, kind: FormField["kind"]): FormField {
  const { label, required } = field;
  if (kind === "single" || kind === "multiple") return { kind, label, required, options: "options" in field ? field.options : ["", ""] };
  return { kind, label, required };
}

export function FormAuthoring({ slide, change }: { slide: FormSlide; change: (slide: FormSlide) => void }) {
  const inputs = useRef<(HTMLInputElement | null)[]>([]);
  const focus = useRef<number | null>(null);

  useEffect(() => {
    if (focus.current === null) return;
    inputs.current[focus.current]?.focus();
    focus.current = null;
  }, [slide.fields.length]);

  function updateField(index: number, field: FormField) {
    change({ ...slide, fields: slide.fields.map((item, position) => position === index ? field : item) });
  }

  return <div className="form-fields-editor">
    {slide.fields.map((field, index) => <fieldset className="form-field-editor" key={index}>
      <legend>Feld {index + 1}</legend>
      <div className="form-input-row">
        <label>Beschriftung
          <input ref={(element) => { inputs.current[index] = element; }} value={field.label} maxLength={maxFormLabelLength}
            placeholder="Was möchtest du wissen?" onChange={(event) => updateField(index, { ...field, label: event.target.value })} />
        </label>
        <button type="button" className="icon-button" disabled={slide.fields.length === 1} aria-label={`Feld ${index + 1} entfernen`}
          onClick={() => {
            focus.current = Math.min(index, slide.fields.length - 2);
            change({ ...slide, fields: slide.fields.filter((_, position) => position !== index) });
          }}><IconTrash size={17} aria-hidden="true" /></button>
      </div>
      <div className="form-field-settings">
        <label>Feldtyp
          <select value={field.kind} onChange={(event) => updateField(index, changeFieldType(field, event.target.value as FormField["kind"]))}>
            {Object.entries(fieldTypes).map(([kind, label]) => <option key={kind} value={kind}>{label}</option>)}
          </select>
        </label>
        <label className="inline-check"><input type="checkbox" checked={field.required}
          onChange={(event) => updateField(index, { ...field, required: event.target.checked })} /> Pflichtfeld</label>
      </div>
      {"options" in field && <div className="form-field-options">
        {field.options.map((option, position) => <div className="form-input-row" key={position}>
          <label>Option {position + 1}
            <input maxLength={maxFormLabelLength} value={option} onChange={(event) => updateField(index, { ...field,
              options: field.options.map((value, i) => i === position ? event.target.value : value),
            })} />
          </label>
          <button type="button" className="icon-button" disabled={field.options.length === 2}
            aria-label={`Option ${position + 1} aus Feld ${index + 1} entfernen`}
            onClick={() => updateField(index, { ...field, options: field.options.filter((_, i) => i !== position) })}>
            <IconTrash size={16} aria-hidden="true" />
          </button>
        </div>)}
        <button type="button" className="button outline small" disabled={field.options.length >= maxFormOptions}
          onClick={() => updateField(index, { ...field, options: [...field.options, ""] })}><IconPlus size={16} aria-hidden="true" /> Option hinzufügen</button>
      </div>}
    </fieldset>)}
    <button type="button" className="button outline small" disabled={slide.fields.length >= maxFormFields} onClick={() => {
      focus.current = slide.fields.length;
      change({ ...slide, fields: [...slide.fields, newFormField()] });
    }}><IconPlus size={16} aria-hidden="true" /> Feld hinzufügen</button>
  </div>;
}
