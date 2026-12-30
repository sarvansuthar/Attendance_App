/** Resolve the shared API origin for separate local servers or same-origin hosting. */
export function getApiBaseUrl(): string | null {
  const configured = process.env.NEXT_PUBLIC_API_BASE_URL?.trim();
  if (configured) return configured.replace(/\/$/, '');
  if (process.env.NEXT_PUBLIC_API_SAME_ORIGIN === 'true' && typeof window !== 'undefined') {
    return window.location.origin;
  }
  return null;
}
