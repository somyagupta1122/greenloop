export function startReservationExpiryJob(expireReservations, {
  intervalMs = 60_000,
  logger = console,
} = {}) {
  let running = false;
  let stopped = false;

  async function run() {
    if (running || stopped) return 0;
    running = true;
    try {
      const expired = await expireReservations();
      if (expired > 0) logger.info(`Expired ${expired} inventory reservation(s).`);
      return expired;
    } catch (error) {
      logger.error("Reservation expiry job failed:", error);
      return 0;
    } finally {
      running = false;
    }
  }

  const timer = setInterval(() => { void run(); }, intervalMs);
  timer.unref();

  return {
    run,
    stop() {
      stopped = true;
      clearInterval(timer);
    },
  };
}
