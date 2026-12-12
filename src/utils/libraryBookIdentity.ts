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
