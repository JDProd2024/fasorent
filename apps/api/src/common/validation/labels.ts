import { registerDecorator, ValidationOptions } from 'class-validator';

/**
 * Libellés traduits { fr: "…", en: "…" } : le français est obligatoire (A-27),
 * chaque valeur est une chaîne de 1 à 120 caractères, les clés sont des codes de langue.
 */
export function IsLabels(options?: ValidationOptions) {
  return (object: object, propertyName: string) =>
    registerDecorator({
      name: 'isLabels',
      target: object.constructor,
      propertyName,
      options: { message: `${propertyName} : objet { fr: "…" } attendu`, ...options },
      validator: {
        validate(value: unknown) {
          if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
          const entries = Object.entries(value as Record<string, unknown>);
          if (entries.length > 10 || typeof (value as Record<string, unknown>).fr !== 'string') return false;
          return entries.every(
            ([k, v]) =>
              /^[a-z]{2}$/.test(k) && typeof v === 'string' && v.trim().length >= 1 && v.length <= 120,
          );
        },
      },
    });
}

export type Labels = Record<string, string>;

export function pickLabel(labels: unknown, locale: string): string {
  const l = (labels ?? {}) as Labels;
  return l[locale] ?? l.fr ?? Object.values(l)[0] ?? '';
}
