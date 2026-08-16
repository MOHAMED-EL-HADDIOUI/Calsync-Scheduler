import { logger } from "./_core/logger";
import { ensureAllUpcomingReminderNotifications } from "./db";

export const REMINDER_SCHEDULER_INTERVAL_MS = 5 * 60 * 1000;

/**
 * Replaces the old read-path reminder fan-out (SE-23): reminders are now created by this
 * background tick instead of during every notification read. The tick is lazy — it does
 * nothing when the database is unavailable — and a running flag prevents overlapping ticks
 * if a pass takes longer than the interval.
 */
export function startReminderScheduler(intervalMs = REMINDER_SCHEDULER_INTERVAL_MS): { stop(): void } {
  let running = false;
  let stopped = false;

  async function tick() {
    if (running || stopped) return;
    running = true;
    try {
      const { ownersChecked } = await ensureAllUpcomingReminderNotifications();
      if (ownersChecked > 0) logger.debug("Reminder scheduler tick completed", { ownersChecked });
    } catch (error) {
      logger.warn("Reminder scheduler tick failed", { error: error instanceof Error ? error.message : String(error) });
    } finally {
      running = false;
    }
  }

  const timer = setInterval(() => void tick(), intervalMs);
  timer.unref?.();
  void tick();

  return {
    stop() {
      if (stopped) return;
      stopped = true;
      clearInterval(timer);
    },
  };
}
