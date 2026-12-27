// Capacitor native hooks for the Android build of Attend Kro.
// Guarded so the same bundle also runs in plain web / PWA.
import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';

let initialized = false;

export function isNative(): boolean {
  return Capacitor.isNativePlatform();
}

/**
 * "Next Class" reminder hook.
 *
 * Called from the dashboard with the next timetable entry. On Android we
 * register a one-shot local notification; on plain web this is a no-op
 * (PWA push needs a separate server, out of scope).
 */
export async function scheduleNextClassReminder(
  entry: { day: string; start: string; courseCode: string; courseName: string; roomNo: string }
): Promise<void> {
  if (!isNative()) return;
  if (!initialized) {
    const perm = await LocalNotifications.requestPermissions();
    initialized = perm.display === 'granted';
  }
  if (!initialized) return;

  const fire = nextOccurrence(entry.day, entry.start);
  // The plugin's `LocalNotification` schema evolved between major versions;
  // keep the shape minimal and cast so the bundle stays version-agnostic.
  const notification = {
    title: `Next: ${entry.courseCode} · ${entry.courseName}`,
    body: `${entry.day} ${entry.start} → Room ${entry.roomNo}`,
    notification: {
      id: 1000,
      scheduledAt: fire.getTime(),
    },
  } as never;
  await LocalNotifications.schedule({ notifications: [notification] });
}

function nextOccurrence(day: string, time: string): Date {
  const days: Record<string, number> = {
    Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6,
  };
  const now = new Date();
  const target = new Date(now);
  target.setHours(0, 0, 0, 0);
  // Advance to the upcoming occurrence of that weekday.
  let diff = ((days[day] ?? 1) - now.getDay() + 7) % 7;
  if (diff === 0 && now.getHours() * 60 + now.getMinutes() >= parseMin(time)) {
    diff = 7;
  }
  target.setDate(now.getDate() + diff);
  const [h, m] = time.split(':').map(Number);
  target.setHours(h, m, 0, 0);
  return target;
}

function parseMin(t: string): number {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
}
