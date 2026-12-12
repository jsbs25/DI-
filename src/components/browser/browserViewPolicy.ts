/**
 * Keep external websites in the original-page browser surface.
 * Only ONE-owned routes may start in the internal reader.
 */
export function shouldUseInternalReader(
  url: string,
  isInternalContentUrl: (value: string) => boolean,
): boolean {
  return url === 'jupiter://home' || isInternalContentUrl(url);
}

export function getExternalPageTitle(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}
