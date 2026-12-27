// Sync badge helper: "Synced X mins ago · Tap to Refresh".

export function timeAgo(iso: string, now: number = Date.now()): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return 'Unknown';
  const sec = Math.max(0, Math.floor((now - then) / 1000));
  if (sec < 10) return 'just now';
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const day = Math.floor(hr / 24);
  return `${day}d ago`;
}

export function syncBadge(iso: string, now: number = Date.now()): string {
  return `Synced ${timeAgo(iso, now)} · Tap to Refresh`;
}

/** Human day-of-week + time for "next class" display. */
export function nextClassLabel(
  day: string,
  start: string,
  courseCode: string,
  courseName: string,
  roomNo: string
): string {
  return `${day} ${start} · ${courseCode} ${courseName} → ${roomNo}`;
}
