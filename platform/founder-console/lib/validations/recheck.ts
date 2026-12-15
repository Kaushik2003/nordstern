import type { FieldPath, FieldValues, UseFormReturn } from 'react-hook-form';

/**
 * Re-check these fields on every change from now on, not only when they lose focus. Otherwise the
 * last error clears as someone presses Continue, the button moves up, and the press is lost.
 */
export function recheckAsTyped<T extends FieldValues>(form: UseFormReturn<T>, names: FieldPath<T>[]) {
  for (const name of names) form.setValue(name, form.getValues(name), { shouldTouch: true });
}
