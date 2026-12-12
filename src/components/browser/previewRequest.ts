/**
 * Fetch the current tab's raw HTML preview with an explicit cancellation boundary.
 * The isolated proxy iframe remains the fallback when this lightweight preview fails.
 */
export async function fetchBrowserPreviewHtml(
  url: string,
  signal: AbortSignal,
  fetchImpl: typeof fetch = fetch,
): Promise<string | null> {
  if (signal.aborted) return null;

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (
    (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
    parsed.username ||
    parsed.password
  ) {
    return null;
  }

  const response = await fetchImpl(
    `/api/browser/raw-html?url=${encodeURIComponent(parsed.toString())}`,
    { signal, credentials: 'same-origin' },
  );
  if (!response.ok) return null;

  const html = await response.text();
  if (signal.aborted || html.length <= 32) return null;
  return html;
}
