/**
 * Stable owner namespace for private Library uploads.
 * The same file imported by two accounts must not share a database ID or vault path.
 */
export function ownerBookNamespace(ownerId: string): string {
  const value = String(ownerId || "").trim();
  if (!value || value === "guest") return "";
  // FNV-1a 64-bit, implemented with BigInt so browser and Node derive the same ID.
  let hash = 14695981039346656037n;
  const prime = 1099511628211n;
  const mask = 0xffffffffffffffffn;
  for (const char of value) {
    hash ^= BigInt(char.codePointAt(0) || 0);
    hash = (hash * prime) & mask;
  }
  return hash.toString(36).padStart(13, "0");
}

export function ownerScopedBookId(baseId: string, ownerId: string): string {
  const base = String(baseId || "").trim();
  const namespace = ownerBookNamespace(ownerId);
  return base && namespace ? `${base}_u${namespace}` : base;
}

/**
 * Reproduce the upload endpoint's canonical book ID prefix.
 * The server currently computes the first 12 hex characters of SHA-1 over
 * the exact uploaded bytes. Offline retry must use the same identity.
 */
export async function serverUploadBookBaseId(
  format: 'pdf' | 'epub' | 'text',
  data: ArrayBuffer
): Promise<string | null> {
  try {
    if (typeof crypto === 'undefined' || !crypto.subtle || !(data instanceof ArrayBuffer)) return null;
    const digest = await crypto.subtle.digest('SHA-1', data);
    const prefix = Array.from(new Uint8Array(digest))
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('')
      .slice(0, 12);
    if (!/^[a-f0-9]{12}$/.test(prefix)) return null;
    const kind = format === 'pdf' ? 'book_pdf_' : format === 'epub' ? 'book_epub_' : 'book_upload_txt_';
    return kind + prefix;
  } catch {
    return null;
  }
}
