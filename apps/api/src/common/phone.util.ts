/** Strip to digits and normalize Belarus mobile to 375XXXXXXXXX. */
export function normalizePhone(phone: string): string {
  let digits = phone.replace(/\D/g, '');
  if (digits.length === 9) {
    digits = `375${digits}`;
  } else if (digits.length === 11 && digits.startsWith('80')) {
    digits = `375${digits.slice(2)}`;
  } else if (digits.length === 10 && digits.startsWith('8')) {
    digits = `375${digits.slice(1)}`;
  }
  return digits;
}

/**
 * True when input is a complete BY mobile after strip:
 * 9 local, 10 (`8…`), 11 (`80…`), or 12 (`375…`). Fragments must not match.
 */
export function isCompleteBelarusMobile(raw: string): boolean {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 9) return true;
  if (digits.length === 10 && digits.startsWith('8')) return true;
  if (digits.length === 11 && digits.startsWith('80')) return true;
  if (digits.length === 12 && digits.startsWith('375')) return true;
  const normalized = normalizePhone(raw);
  return normalized.length === 12 && normalized.startsWith('375');
}

export function phonesMatch(a: string, b: string): boolean {
  if (!isCompleteBelarusMobile(a) || !isCompleteBelarusMobile(b)) return false;
  const left = normalizePhone(a);
  const right = normalizePhone(b);
  if (!left || !right) return false;
  if (left === right) return true;
  return left.slice(-9) === right.slice(-9);
}

export function shadowEmailForPhone(phoneNormalized: string): string {
  return `shadow+${phoneNormalized}@fitgo.internal`;
}

/** Unique email for shadow clients created without a phone. */
export function shadowEmailForLocalId(id: string): string {
  return `shadow+local.${id}@fitgo.internal`;
}
