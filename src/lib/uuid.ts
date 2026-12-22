const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_REGEX.test(value.trim());
}

/**
 * Converts blank/empty strings or invalid placeholders to `null`
 * so PostgreSQL UUID columns never receive `""`.
 */
export function nullableUuid(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return UUID_REGEX.test(trimmed) ? trimmed : null;
}

/**
 * Validates a required UUID field and returns a clear Thai error message
 * when missing or malformed.
 */
export function requireUuid(
  value: unknown,
  fieldLabelTh: string
): { ok: true; value: string } | { ok: false; error: string } {
  if (typeof value !== 'string' || !value.trim()) {
    return { ok: false, error: `กรุณาเลือก${fieldLabelTh}ให้ถูกต้อง` };
  }
  const trimmed = value.trim();
  if (!UUID_REGEX.test(trimmed)) {
    return { ok: false, error: `รหัสอ้างอิงของ${fieldLabelTh}ไม่ถูกต้อง (ไม่ใช่ UUID)` };
  }
  return { ok: true, value: trimmed };
}

/**
 * Trims optional text fields and converts empty strings to `null`
 * (prevents unique constraint collisions on optional codes like student_code/employee_code).
 */
export function nullableText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}
