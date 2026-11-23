const KEY = 'earth_one_device_id';

export function getClientDeviceId(): string {
  try {
    const existing = localStorage.getItem(KEY);
    if (existing && existing.trim()) return existing.trim();
    const id = (typeof crypto !== 'undefined' && 'randomUUID' in crypto)
      ? crypto.randomUUID()
      : `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
    localStorage.setItem(KEY, id);
    return id;
  } catch {
    return `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
  }
}
