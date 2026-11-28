/** Build something that may fail (the 3D scene needs WebGL); on failure use a stand-in so the rest of the page still works. */
export function withFallback<T>(create: () => T, fallback: (err: Error) => T): T {
  try { return create(); } catch (e) { return fallback(e as Error); }
}
