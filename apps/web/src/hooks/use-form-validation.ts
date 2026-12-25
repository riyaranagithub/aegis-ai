'use client';

import { useCallback, useState } from 'react';
import { runRules, type ValidationRule } from '@/lib/validation';

export type FieldSchema<T extends Record<string, string>> = {
  [K in keyof T]: ValidationRule[];
};

export function useFormValidation<T extends Record<string, string>>(
  initialValues: T,
  schema: FieldSchema<T>,
) {
  const [values, setValues] = useState<T>(initialValues);
  const [errors, setErrors] = useState<Partial<Record<keyof T, string>>>({});
  const [touched, setTouched] = useState<Partial<Record<keyof T, boolean>>>({});

  const validateField = useCallback(
    <K extends keyof T>(field: K, value: string): string | null => {
      return runRules(value, schema[field]);
    },
    [schema],
  );

  const setFieldValue = useCallback(
    <K extends keyof T>(field: K, value: string) => {
      setValues((prev) => ({ ...prev, [field]: value }));
      if (touched[field]) {
        const err = validateField(field, value);
        setErrors((prev) => ({ ...prev, [field]: err ?? undefined }));
      }
    },
    [touched, validateField],
  );

  const touchField = useCallback(
    <K extends keyof T>(field: K) => {
      setTouched((prev) => ({ ...prev, [field]: true }));
      const err = validateField(field, values[field] ?? '');
      setErrors((prev) => ({ ...prev, [field]: err ?? undefined }));
    },
    [validateField, values],
  );

  const validateAll = useCallback((): boolean => {
    const nextErrors: Partial<Record<keyof T, string>> = {};
    const nextTouched: Partial<Record<keyof T, boolean>> = {};
    let valid = true;

    (Object.keys(schema) as Array<keyof T>).forEach((field) => {
      nextTouched[field] = true;
      const err = validateField(field, values[field] ?? '');
      if (err) {
        nextErrors[field] = err;
        valid = false;
      }
    });

    setTouched(nextTouched);
    setErrors(nextErrors);
    return valid;
  }, [schema, validateField, values]);

  const resetForm = useCallback(
    (nextValues?: T) => {
      setValues(nextValues ?? initialValues);
      setErrors({});
      setTouched({});
    },
    [initialValues],
  );

  return {
    values,
    errors,
    touched,
    setFieldValue,
    touchField,
    validateAll,
    resetForm,
  };
}
