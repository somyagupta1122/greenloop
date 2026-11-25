export function startOfferExpiryJob(expireOffers, {
  intervalMs = 60_000,
  logger = console,
} = {}) {
  let running = false;
  let stopped = false;

  async function run() {
    if (running || stopped) return { offersExpired: 0, amendmentsExpired: 0 };
    running = true;
    try {
      const result = await expireOffers();
      if (result.offersExpired || result.amendmentsExpired) {
        logger.info(`Expired ${result.offersExpired} offer(s) and ${result.amendmentsExpired} amendment(s).`);
      }
      return result;
    } catch (error) {
      logger.error("Offer expiry job failed:", error);
      return { offersExpired: 0, amendmentsExpired: 0 };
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
