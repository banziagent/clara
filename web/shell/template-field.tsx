/**
 * The template a new ticket starts from (D14), shown only when the board has templates. Picking
 * one fills in the type and priority the form shows, which the person can still change; the
 * server adds the template's labels, sections and criteria when the ticket is made.
 *
 * It is part of the first load rather than a lazy chunk, because it is smaller than what a
 * chunk of its own costs there: measured, a lazy import moved shared modules (the JSX runtime,
 * the form components) out of the first load's chunk into chunks of their own, which added
 * more than this field does.
 */
import { Field } from '../components/ui.js';

/** A template as `template.list` gives it, with only what the form reads. */
export interface TemplateChoice {
  name: string;
  type?: string;
  priority?: string;
  labels: string[];
}

/** What the form changes when a template is picked: nothing it does not set. */
export function startFrom(
  templates: readonly TemplateChoice[],
  name: string,
): { template?: string; type?: string; priority?: string } {
  const chosen = templates.find((template) => template.name === name);
  if (chosen === undefined) return {};
  return {
    template: chosen.name,
    ...(chosen.type === undefined ? {} : { type: chosen.type }),
    ...(chosen.priority === undefined ? {} : { priority: chosen.priority }),
  };
}

export function TemplateField({
  templates,
  value,
  onPick,
}: {
  templates: readonly TemplateChoice[];
  value: string | undefined;
  onPick(start: ReturnType<typeof startFrom>): void;
}) {
  return (
    <Field
      id="new-template"
      label="Template"
      hint="Adds its labels, sections and criteria. A description replaces its opening text."
    >
      <select
        id="new-template"
        class="select"
        value={value ?? ''}
        aria-describedby="new-template-hint"
        onChange={(event) => onPick(startFrom(templates, event.currentTarget.value))}
      >
        <option value="">None</option>
        {templates.map((template) => (
          <option key={template.name} value={template.name}>
            {template.name}
          </option>
        ))}
      </select>
    </Field>
  );
}
