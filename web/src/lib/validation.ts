/**
 * DI Test — Input Validation & Data Sanitization Library (v0.5.2)
 * Defensive input verification, anti-injection, and payload bounds checking.
 */

const UUID_REGEX = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

/**
 * Validates whether a string is a valid RFC 4122 UUID (v1-v5).
 */
export function isValidUuid(id: unknown): id is string {
  if (typeof id !== 'string') return false;
  return UUID_REGEX.test(id);
}

/**
 * Strips dangerous null bytes and control characters from text inputs.
 * Enforces a strict maximum character limit.
 */
export function sanitizeText(text: unknown, maxLength: number = 5000): string {
  if (typeof text !== 'string') return '';
  // Remove null bytes and non-printable control characters (except newline, carriage return, tab)
  const cleaned = text.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '').trim();
  return cleaned.slice(0, maxLength);
}

/**
 * Parses and clamps an integer strictly within defined boundaries.
 */
export function parseBoundedInt(val: unknown, min: number, max: number, defaultValue: number): number {
  const parsed = typeof val === 'number' ? val : parseInt(String(val), 10);
  if (isNaN(parsed) || !isFinite(parsed)) {
    return defaultValue;
  }
  return Math.max(min, Math.min(max, Math.trunc(parsed)));
}

/**
 * Validates biometric facial snapshot payloads.
 * Ensures the payload is valid base64 image data within strict size limits (default 2MB)
 * and without embedded script injection or corrupt byte lengths.
 */
export function validateBiometricPayload(
  payload: unknown,
  maxSizeBytes: number = 2 * 1024 * 1024
): { valid: boolean; error?: string; byteLength?: number } {
  if (typeof payload !== 'string' || payload.trim().length === 0) {
    return { valid: false, error: 'Missing or empty image payload' };
  }

  let base64Data = payload.trim();
  // Strip data URI scheme if present (e.g. data:image/jpeg;base64,...)
  if (base64Data.startsWith('data:image/')) {
    const commaIdx = base64Data.indexOf(',');
    if (commaIdx === -1) {
      return { valid: false, error: 'Malformed data URI header' };
    }
    base64Data = base64Data.substring(commaIdx + 1);
  }

  // Check for malicious payload characteristics (e.g. script injection or control chars)
  if (/[<>\n\r\t\0]/.test(base64Data)) {
    return { valid: false, error: 'Image data contains prohibited control characters or script tokens' };
  }

  // Rough estimation of decoded size from base64 string length
  const estimatedBytes = Math.ceil((base64Data.length * 3) / 4);
  if (estimatedBytes > maxSizeBytes) {
    return {
      valid: false,
      error: `Image payload exceeds maximum allowed size of ${Math.round(maxSizeBytes / 1024 / 1024)}MB`,
    };
  }

  // Minimum size check (must be at least 64 bytes to constitute an image)
  if (estimatedBytes < 64) {
    return { valid: false, error: 'Image payload is too small to contain valid facial data' };
  }

  // Validate base64 structure
  try {
    const decoded = Buffer.from(base64Data, 'base64');
    if (decoded.length === 0) {
      return { valid: false, error: 'Invalid base64 encoding' };
    }
    return { valid: true, byteLength: decoded.length };
  } catch {
    return { valid: false, error: 'Failed to decode base64 image buffer' };
  }
}
