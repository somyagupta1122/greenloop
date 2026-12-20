import { labTestRoutes } from './lab-test.routes.mjs';
import { whatsAppRoutes } from './whatsapp.routes.mjs';
import { authRoutes } from './auth.routes.mjs';
import { datasetRoutes } from './dataset.routes.mjs';
import { actionRoutes } from './actions.routes.mjs';
import { uploadRoutes } from './uploads.routes.mjs';
import { paymentRoutes } from './payments.routes.mjs';
import { driverRoutes } from './driver.routes.mjs';
import { adminRoutes } from './admin.routes.mjs';
import { auctionsRoutes } from './auctions.routes.mjs';
import { monetizationRoutes } from './monetization.routes.mjs';
import { aiRoutes } from './ai.routes.mjs';

export function createRoutes({ authController, datasetController, actionsController, uploadsController, paymentsController, driverController, adminController, auctionsController, monetizationController, aiController, passportController, reservationController, bookingController, offerController, dealController, orderLogisticsController, marketPricingController, labTestController, whatsAppController, receiverCartController, requireAuth, optionalAuth, systemController }) {
  return [
    { method: 'GET', path: '/api/health', middleware: [], controller: systemController.health },
    ...authRoutes(authController),
    ...datasetRoutes(datasetController, requireAuth),
    ...actionRoutes(actionsController, requireAuth),
    ...uploadRoutes(uploadsController, requireAuth, optionalAuth),
    ...paymentRoutes(paymentsController),
    ...(orderLogisticsController ? [
      { method: 'POST', path: '/api/driver/pickup/verify', middleware: [], controller: orderLogisticsController.verifyPickup },
      { method: 'GET', path: '/api/orders/:id', middleware: [requireAuth], controller: orderLogisticsController.getOrder },
      { method: 'POST', path: '/api/orders/:id/transport-request', middleware: [requireAuth], controller: orderLogisticsController.createTransportRequest },
    ] : []),
    ...(driverController ? driverRoutes(driverController) : []),
    ...(aiController ? aiRoutes(aiController, passportController, requireAuth) : []),
    ...(reservationController ? [
      { method: 'POST', path: '/api/reservations', middleware: [requireAuth], controller: reservationController.create },
      { method: 'POST', path: '/api/passport/:id/publish', middleware: [requireAuth], controller: reservationController.publish },
    ] : []),
    ...(bookingController ? [
      { method: 'POST', path: '/api/reservations/:id/confirm', middleware: [requireAuth], controller: bookingController.confirmReservation },
    ] : []),
    ...(offerController ? [
      { method: 'POST', path: '/api/passports/:id/offers', middleware: [requireAuth], controller: offerController.createReceiverOffer },
      { method: 'POST', path: '/api/offers/receiver/:id', middleware: [requireAuth], controller: offerController.createReceiverOffer },
      { method: 'POST', path: '/api/offers', middleware: [requireAuth], controller: offerController.create },
      { method: 'GET', path: '/api/offers/:id', middleware: [requireAuth], controller: offerController.get },
      { method: 'PATCH', path: '/api/offers/:id', middleware: [requireAuth], controller: offerController.update },
      { method: 'POST', path: '/api/offers/:id/accept', middleware: [requireAuth], controller: offerController.accept },
      { method: 'POST', path: '/api/offers/:id/reject', middleware: [requireAuth], controller: offerController.reject },
      { method: 'POST', path: '/api/offers/:id/checkout', middleware: [requireAuth], controller: offerController.checkout },
      { method: 'POST', path: '/api/offers/:id/messages', middleware: [requireAuth], controller: offerController.addMessage },
    ] : []),
    ...(dealController ? [
      { method: 'GET', path: '/api/deals/:id', middleware: [requireAuth], controller: dealController.get },
      { method: 'POST', path: '/api/deals/:id/amendments', middleware: [requireAuth], controller: dealController.createAmendment },
      { method: 'POST', path: '/api/deals/:id/amendments/:amendmentId/approve', middleware: [requireAuth], controller: dealController.approveAmendment },
      { method: 'POST', path: '/api/deals/:id/payment', middleware: [requireAuth], controller: dealController.initiatePayment },
    ] : []),
    ...(marketPricingController ? [
      { method: 'POST', path: '/api/passport/pricing', middleware: [requireAuth], controller: marketPricingController.previewPassportPricing },
      { method: 'GET', path: '/api/passport/:id/pricing', middleware: [requireAuth], controller: marketPricingController.getPassportPricing },
    ] : []),
    ...(receiverCartController ? [
      { method: 'GET', path: '/api/cart', middleware: [requireAuth], controller: receiverCartController.get },
      { method: 'POST', path: '/api/cart/items', middleware: [requireAuth], controller: receiverCartController.addItem },
      { method: 'PUT', path: '/api/cart/items', middleware: [requireAuth], controller: receiverCartController.setItem },
      { method: 'DELETE', path: '/api/cart/items/:passportId', middleware: [requireAuth], controller: receiverCartController.removeItem },
      { method: 'DELETE', path: '/api/cart', middleware: [requireAuth], controller: receiverCartController.clear },
      { method: 'POST', path: '/api/cart/checkout', middleware: [requireAuth], controller: receiverCartController.checkout },
    ] : []),
    ...(labTestController ? labTestRoutes(labTestController, requireAuth) : []),
    ...(whatsAppController ? whatsAppRoutes(whatsAppController) : []),
    ...adminRoutes(adminController, requireAuth),
    ...auctionsRoutes(auctionsController, requireAuth),
    ...monetizationRoutes(monetizationController, requireAuth),
    { method: '*', path: '/api/*', middleware: [requireAuth], controller: () => false },
  ];
}
