import { createServer } from 'node:http';
import { readFileSync, writeFileSync, existsSync, statSync, mkdirSync } from 'node:fs';
import { resolve, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, randomUUID } from 'node:crypto';
import { openDatabase } from './database/openDatabase.mjs';
import { ApiError, requireThat } from './validation.mjs';
import { createDatasetModel } from './models/dataset.model.mjs';
import { createSessionModel } from './models/session.model.mjs';
import { createUploadModel } from './models/upload.model.mjs';
import { createUserModel } from './models/user.model.mjs';
import { createNegotiationModel } from './models/negotiation.model.mjs';
import { createPaymentModel } from './models/payment.model.mjs';
import { createAdminModel } from './models/admin.model.mjs';
import { createSupportModel } from './models/support.model.mjs';
import { createAuctionModel } from './models/auction.model.mjs';
import { requireAuthentication, optionalAuthentication } from './middleware/auth.middleware.mjs';
import { createSecurityMiddleware } from './middleware/security.middleware.mjs';
import { createActionService } from './services/action.service.mjs';
import { createAuthService } from './services/auth.service.mjs';
import { createDatasetService } from './services/dataset.service.mjs';
import { createUploadService } from './services/upload.service.mjs';
import { createPaymentService } from './services/payment.service.mjs';
import { createMockPaymentProvider } from './services/payment-provider.mock.mjs';
import { createActionsController } from './controllers/actions.controller.mjs';
import { createAuthController } from './controllers/auth.controller.mjs';
import { createDatasetController } from './controllers/dataset.controller.mjs';
import { createSystemController } from './controllers/system.controller.mjs';
import { createUploadsController } from './controllers/uploads.controller.mjs';
import { createPaymentsController } from './controllers/payments.controller.mjs';
import { createDriverService } from './services/driver.service.mjs';
import { createDriverController } from './controllers/driver.controller.mjs';
import { createAdminController } from './controllers/admin.controller.mjs';
import { createAdminService } from './services/admin.service.mjs';
import { createAuctionService } from './services/auction.service.mjs';
import { createAuctionsController } from './controllers/auctions.controller.mjs';
import { createMonetizationModel } from './models/monetization.model.mjs';
import { createMonetizationService } from './services/monetization.service.mjs';
import { createMonetizationController } from './controllers/monetization.controller.mjs';
import { createAiController } from './controllers/ai.controller.mjs';
import { createPassportController } from './controllers/passport.controller.mjs';
import { createPassportService } from './services/passportService.mjs';
import { createInventoryService } from './services/inventory.service.mjs';
import { createReservationController } from './controllers/reservation.controller.mjs';
import { createBookingController } from './controllers/booking.controller.mjs';
import { createOfferService } from './services/offer.service.mjs';
import { createDealService } from './services/deal.service.mjs';
import { createPickupTokenService } from './services/pickupTokenService.mjs';
import { createTransportRequestService } from './services/transportRequestService.mjs';
import { createOrderLogisticsService } from './services/orderLogistics.service.mjs';
import { createOfferController } from './controllers/offer.controller.mjs';
import { createDealController } from './controllers/deal.controller.mjs';
import { createOrderLogisticsController } from './controllers/order-logistics.controller.mjs';
import { startOfferExpiryJob } from './cron/offerExpiryJob.mjs';
import { startReservationExpiryJob } from './cron/reservationExpiryJob.mjs';
import { createMarketPricingController } from './controllers/market-pricing.controller.mjs';
import { createMarketPricingService } from './services/marketPricingService.mjs';
import { createMarketPriceService } from './services/market-price.service.mjs';
import { migratePassportRecords } from './database/passportMigration.mjs';
import { createLabTestService } from './services/lab-test.service.mjs';
import { createLabTestController } from './controllers/lab-test.controller.mjs';
import { createWhatsAppService } from './services/whatsapp.service.mjs';
import { createWhatsAppController } from './controllers/whatsapp.controller.mjs';
import { createReceiverCartService } from './services/receiverCart.service.mjs';
import { createReceiverCartController } from './controllers/receiver-cart.controller.mjs';
import { createRoutes } from './routes/index.mjs';
import { openPostgres } from './database/postgres.mjs';
import { bufferedResponse } from './controllers/bufferedResponse.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

function matchRoute(route, method, path) {
  if (route.method !== '*' && route.method !== method) return null;
  if (route.path.endsWith('/*')) return path.startsWith(route.path.slice(0, -1)) ? {} : null;
  const names = [];
  const pattern = route.path.split('/').map(segment => {
    if (!segment.startsWith(':')) return segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    names.push(segment.slice(1));
    return '([^/]+)';
  }).join('/');
  const matched = new RegExp(`^${pattern}$`).exec(path);
  if (!matched) return null;
  return Object.fromEntries(names.map((name, index) => [name, matched[index + 1]]));
}

function serveFrontend(req, res, path) {
  requireThat(['GET', 'HEAD'].includes(req.method), 'Method not allowed.', 405);
  const dist = resolve(root, 'frontend/dist');
  const requested = resolve(dist, `.${decodeURIComponent(path)}`);
  requireThat(requested.startsWith(dist + '/') || requested.startsWith(dist + '\\') || requested === dist, 'Invalid path.', 400);
  const staticFile = Boolean(extname(requested));
  if (staticFile) requireThat(existsSync(requested) && statSync(requested).isFile(), 'File not found.', 404);
  const file = staticFile ? requested : resolve(dist, path === '/' ? 'index.html' : 'app.html');
  requireThat(existsSync(file), 'Build the frontend with npm run build, or run npm run dev.', 404);
  const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.woff2': 'font/woff2', '.mp4': 'video/mp4' }[extname(file)] ?? 'application/octet-stream';
  res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': file.endsWith('.html') ? 'no-cache' : 'public, max-age=3600' });
  res.end(req.method === 'HEAD' ? undefined : readFileSync(file));
}

function pickupSigningSecret(dataDir, production, configuredSecret) {
  const environmentSecret = configuredSecret ?? process.env.PICKUP_TOKEN_SECRET;
  if (environmentSecret) return environmentSecret;
  requireThat(!production, 'Set PICKUP_TOKEN_SECRET to a secret of at least 32 bytes in production.', 500);
  const secretPath = resolve(dataDir, '.pickup-token-secret');
  if (existsSync(secretPath)) return readFileSync(secretPath, 'utf8').trim();
  const secret = randomBytes(32).toString('base64url');
  try {
    writeFileSync(secretPath, secret, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    return readFileSync(secretPath, 'utf8').trim();
  }
  return secret;
}

export function createBackend(options = {}) {
  const production = process.env.NODE_ENV === 'production';
  requireThat(!production || process.env.PUBLIC_ORIGIN?.startsWith('https://'), 'Set an HTTPS PUBLIC_ORIGIN for production.', 500);
  const dataDir = options.dataDir ?? resolve(root, 'server/data');
  const provider = options.databaseProvider ?? process.env.DATABASE_PROVIDER ?? (process.env.SUPABASE_DB_URL ? 'postgres' : 'sqlite');
  requireThat(['sqlite', 'postgres'].includes(provider), 'DATABASE_PROVIDER must be sqlite or postgres.', 500);
  mkdirSync(dataDir, { recursive: true });
  const postgres = provider === 'postgres' ? openPostgres(options.postgres) : null;
  const db = postgres ?? openDatabase(dataDir);
  // Keep Feature 1–6 auxiliary records on their current schema until matching
  // PostgreSQL migrations and model adapters are available for those tables.
  const featureDb = postgres ? openDatabase(dataDir) : db;
  const datasetModel = postgres?.datasetModel ?? createDatasetModel(db);
  const sessionModel = postgres?.sessionModel ?? createSessionModel(db);
  const uploadModel = postgres?.uploadModel ?? createUploadModel(db);
  const userModel = postgres?.userModel ?? createUserModel(db);
  const negotiationModel = postgres?.negotiationModel ?? createNegotiationModel(featureDb);
  const paymentModel = postgres?.paymentModel ?? createPaymentModel(featureDb);
  const adminModel = createAdminModel(featureDb);
  const supportModel = createSupportModel(featureDb);
  const auctionModel = createAuctionModel(featureDb);
  const monetizationModel = createMonetizationModel(featureDb);
  datasetModel.initialize();
  if (!postgres) migratePassportRecords(featureDb, datasetModel.load().materials);
  if (!postgres) supportModel.ensureRequests(datasetModel.load().supportRequests);

  const paymentProvider = options.paymentProvider ?? createMockPaymentProvider(options.paymentOptions);
  const monetizationService = createMonetizationService({ model: monetizationModel, provider: paymentProvider, datasetModel, userModel, adminModel, auctionModel });
  const paymentService = createPaymentService({ paymentModel, provider: paymentProvider, datasetModel, monetizationModel, monetizationService,
    runWebhook: operation => postgres ? postgres.run(operation) : operation() });
  const datasetService = createDatasetService({ datasetModel, userModel, negotiationModel, paymentModel, supportModel, adminModel, auctionModel, monetizationService });
  const auctionService = createAuctionService({ auctionModel, datasetModel, datasetService, userModel, adminModel, negotiationModel, monetizationService });
  const authService = createAuthService({ userModel, sessionModel, datasetModel, dataDir, production, adminModel });
  const actionService = createActionService({ datasetModel, datasetService, userModel, uploadModel, negotiationModel, paymentService, supportModel, auctionService });
  const inventoryService = createInventoryService({
    database: featureDb,
    featureQuery: postgres?.featureQuery,
    datasetModel,
    actionService,
    now: options.now,
  });
  inventoryService.initialize();
  actionService.setInventoryService(inventoryService);
  const pickupTokenService = createPickupTokenService({
    secret: pickupSigningSecret(dataDir, production, options.pickupTokenSecret),
    now: options.now,
  });
  const transportRequestService = createTransportRequestService({ now: options.now });
  const orderLogisticsService = createOrderLogisticsService({
    database: featureDb,
    featureQuery: postgres?.featureQuery,
    datasetModel,
    userModel,
    pickupTokenService,
    transportRequestService,
    now: options.now,
  });
  const dealService = createDealService({
    database: featureDb,
    featureQuery: postgres?.featureQuery,
    datasetModel,
    userModel,
    actionService,
    inventoryService,
    paymentService,
    orderLogisticsService,
    now: options.now,
  });
  const offerService = createOfferService({
    database: featureDb,
    featureQuery: postgres?.featureQuery,
    datasetModel,
    userModel,
    actionService,
    negotiationModel,
    inventoryService,
    now: options.now,
  });
  offerService.setDealService(dealService);
  paymentService.setDealPaymentHandler(dealService.handlePaymentUpdate);
  const passportService = createPassportService({
    database: featureDb,
    featureQuery: postgres?.featureQuery,
    datasetModel,
    actionService,
  });
  const marketPricingService = createMarketPricingService({
    datasetModel,
    marketPriceService: options.marketPriceService ?? createMarketPriceService(),
    getFieldProvenance: passportService.getFieldProvenance,
  });
  const uploadService = createUploadService({ uploadModel, datasetService, datasetModel });
  const requireAuth = requireAuthentication(authService);
  const optionalAuth = optionalAuthentication(authService);
  const authController = createAuthController(authService);
  const datasetController = createDatasetController(datasetService);
  const actionsController = createActionsController(actionService);
  const uploadsController = createUploadsController(uploadService, postgres?.readUpload);
  const paymentsController = createPaymentsController(paymentService);
  const driverService = createDriverService({ datasetModel, paymentService, pickupTokenService });
  const driverController = createDriverController(driverService);
  const adminService = createAdminService({ adminModel, supportModel, userModel, sessionModel, datasetModel, negotiationModel, auctionService,
    paymentModel, monetizationService, paymentReady: Boolean(paymentProvider && typeof paymentProvider.createPaymentIntent === 'function') });
  const adminController = createAdminController(adminService);
  const auctionsController = createAuctionsController(auctionService);
  const systemController = createSystemController();
  const aiController = createAiController();
  const passportController = createPassportController(passportService);
  const reservationController = createReservationController(inventoryService);
  const bookingController = createBookingController(inventoryService);
  const offerController = createOfferController(offerService);
  const dealController = createDealController(dealService);
  const orderLogisticsController = createOrderLogisticsController(orderLogisticsService);
  const marketPricingController = createMarketPricingController(marketPricingService);
  const labTestService = createLabTestService({ datasetModel, datasetService, userModel });
  const labTestController = createLabTestController(labTestService);
  const whatsAppService = createWhatsAppService({ datasetModel, offerService, userModel, database: featureDb });
  offerService.setWhatsAppService(whatsAppService);
  const whatsAppController = createWhatsAppController(whatsAppService);
  const receiverCartService = createReceiverCartService({
    database: featureDb,
    featureQuery: postgres?.featureQuery,
    datasetModel,
    userModel,
    paymentModel,
    inventoryService,
    actionService,
    postgres: Boolean(postgres),
    now: options.now,
  });
  const receiverCartController = createReceiverCartController(receiverCartService);
  const routes = createRoutes({ authController, datasetController, actionsController, uploadsController, paymentsController, driverController, adminController, auctionsController, monetizationController: createMonetizationController(monetizationService), aiController, passportController, reservationController, bookingController, offerController, dealController, orderLogisticsController, marketPricingController, labTestController, whatsAppController, receiverCartController, requireAuth, optionalAuth, systemController });
  const allowedOrigins = new Set(options.origins ?? (production ? [process.env.PUBLIC_ORIGIN] : [process.env.PUBLIC_ORIGIN ?? 'http://localhost:5173', 'http://localhost:3001', 'http://localhost:4173', 'http://localhost:5199']));
  const security = createSecurityMiddleware({ allowedOrigins });

  const server = createServer(async (req, res) => {
    let path;
    const requestId = randomUUID();
    try {
      const url = new URL(req.url, 'http://localhost');
      path = url.pathname;
      security.apply(req, res);
      const response = bufferedResponse(res);
      const handle = async () => {
        if (path.startsWith('/api/')) supportModel.ensureRequests(datasetModel.load().supportRequests);
        for (const route of routes) {
          const params = matchRoute(route, req.method, path);
          if (params === null) continue;
          const context = { req, res: response, path, url, params, user: undefined };
          for (const middleware of route.middleware) await middleware(req, response, context);
          if (await route.controller(context)) return;
          break;
        }
        if (path.startsWith('/api/')) throw new ApiError(404, 'API endpoint not found.');
        serveFrontend(req, response, path);
      };
      if (postgres && path.startsWith('/api/')) await postgres.run(handle);
      else await handle();
      response.flush();
    } catch (error) {
      if (!res.headersSent) {
        const status = error.status ?? 500;
        const message = error.status ? error.message : 'An unexpected server error occurred.';
        if (status >= 500) {
          try { adminModel.addIncident({ requestId, occurredAt: new Date().toISOString(), method: req.method ?? 'UNKNOWN', route: path ?? '/', category: 'internal_error', statusCode: status }); } catch { /* Incident reporting must not mask the original failure. */ }
        }
        res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Request-Id': requestId });
        res.end(JSON.stringify({ error: message, requestId }));
      } else {
        res.end();
      }
      if (!error.status) console.error(error);
    }
  });
  server.on('close', () => {
    if (postgres) {
      Promise.resolve(postgres.close()).catch(error => console.error('Database close failed:', error.message));
      featureDb.close();
    } else db.close();
  });
  server.startReservationExpiryJob = (jobOptions) => startReservationExpiryJob(
    () => postgres
      ? postgres.run(() => inventoryService.expireReservations())
      : inventoryService.expireReservations(),
    jobOptions,
  );
  server.startOfferExpiryJob = (jobOptions) => startOfferExpiryJob(
    () => postgres
      ? postgres.run(() => offerService.expireOffers())
      : offerService.expireOffers(),
    jobOptions,
  );
  server.databaseReady = () => postgres ? postgres.run(() => undefined) : Promise.resolve();
  return server;
}
