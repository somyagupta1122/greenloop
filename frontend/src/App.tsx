import { lazy, Suspense, type ComponentType, type LazyExoticComponent } from "react";
import { Navigate, Route, BrowserRouter as Router, Routes, useParams } from "react-router";
import { ScrollToTop } from "./components/common/ScrollToTop";
import { ErrorBoundary } from "./components/common/ErrorBoundary";
import { GreenLoopStoreProvider } from "./store/GreenLoopStore";
import { AuthProvider } from "./context/AuthContext";
import ProtectedRoute from "./components/auth/ProtectedRoute";
import PublicLanding from "./pages/site/PublicLanding";
import AppLayout from "./layout/AppLayout";

function OfferNegotiationRedirect() {
  const { offerId } = useParams();
  return <Navigate to={`/app/negotiations/${offerId || ""}`} replace />;
}

function OrderWorkspaceRedirect() {
  const { orderId } = useParams();
  return <Navigate to={`/app/orders/${orderId || ""}`} replace />;
}

function lazyWithRetry<T extends ComponentType<any>>(
  factory: () => Promise<{ default: T }>,
  retries = 2
): LazyExoticComponent<T> {
  return lazy(async () => {
    let attempt = 0;
    while (attempt <= retries) {
      try {
        return await factory();
      } catch (err) {
        attempt++;
        if (attempt > retries) {
          const isChunkError =
            err instanceof Error &&
            (/Failed to fetch dynamically imported module/i.test(err.message) ||
              /Loading chunk .* failed/i.test(err.message));
          if (isChunkError) {
            const lastReload = Number(sessionStorage.getItem("chunk_reload_lock") || "0");
            if (Date.now() - lastReload > 8000) {
              sessionStorage.setItem("chunk_reload_lock", String(Date.now()));
              window.location.reload();
              return new Promise<{ default: T }>(() => {});
            }
          }
          throw err;
        }
        await new Promise((resolve) => setTimeout(resolve, 300 * attempt));
      }
    }
    return factory();
  });
}

const SignIn = lazyWithRetry(() => import("./pages/AuthPages/SignIn"));
const SignUp = lazyWithRetry(() => import("./pages/AuthPages/SignUp"));
const ForgotPassword = lazyWithRetry(() => import("./pages/AuthPages/ForgotPassword"));
const Onboarding = lazyWithRetry(() => import("./pages/AuthPages/Onboarding"));
const Allocations = lazyWithRetry(() => import("./pages/app/Allocations"));
const Dashboard = lazyWithRetry(() => import("./pages/app/Dashboard/Dashboard"));
const Materials = lazyWithRetry(() => import("./pages/app/Materials"));
const NewSurvey = lazyWithRetry(() => import("./pages/app/NewSurvey"));
const Projects = lazyWithRetry(() => import("./pages/app/Projects"));
const ProjectDetails = lazyWithRetry(() => import("./pages/app/ProjectDetails"));
const Verification = lazyWithRetry(() => import("./pages/app/Verification"));
const Explore = lazyWithRetry(() => import("./pages/app/Explore"));
const Auctions = lazyWithRetry(() => import("./pages/app/Auctions"));
const NegotiationPage = lazyWithRetry(() => import("./pages/app/NegotiationPage"));
const NegotiationInbox = lazyWithRetry(() => import("./pages/app/NegotiationInbox"));
const PassportOfferStartPage = lazyWithRetry(() => import("./pages/app/PassportOfferStartPage"));
const Profile = lazyWithRetry(() => import("./pages/app/Profile"));
const Support = lazyWithRetry(() => import("./pages/app/Support"));
const Settings = lazyWithRetry(() => import("./pages/app/Settings"));
const MaterialPassport = lazyWithRetry(() => import("./pages/app/MaterialPassport"));
const AuditTrail = lazyWithRetry(() => import("./pages/app/AuditTrail"));
const BookingsDeliveries = lazyWithRetry(
  () => import("./pages/app/BookingsDeliveries"),
);
const ProcurementAssistantPage = lazyWithRetry(
  () => import("./pages/app/ProcurementAssistantPage"),
);
const NotFound = lazyWithRetry(() => import("./pages/app/../OtherPage/NotFound"));
const ReceiverOverview = lazyWithRetry(() => import("./pages/app/receiver/Overview"));
const ReceiverVerificationPage = lazyWithRetry(
  () => import("./pages/app/receiver/ReceiverVerification"),
);
const ReceiverCart = lazyWithRetry(() => import("./pages/app/receiver/ReceiverCart"));
const ReceiverCheckout = lazyWithRetry(() => import("./pages/app/receiver/ReceiverCheckout"));
const ReceiverCheckoutConfirmation = lazyWithRetry(() => import("./pages/app/receiver/ReceiverCheckoutConfirmation"));
const ProviderMaterialDetails = lazyWithRetry(
  () => import("./pages/app/receiver/ProviderMaterialDetails"),
);
const ReceiverInventory = lazyWithRetry(
  () => import("./pages/app/receiver/Inventory"),
);
const WorkspaceSelector = lazyWithRetry(
  () => import("./pages/app/WorkspaceSelector"),
);
const PhonePaymentApproval = lazyWithRetry(
  () => import("./pages/app/PhonePaymentApproval"),
);
const DriverTransporterView = lazyWithRetry(
  () => import("./pages/app/DriverTransporterView"),
);
const AdminProtectedRoute = lazyWithRetry(() => import("./components/admin/AdminProtectedRoute"));
const AdminRoleRoute = lazyWithRetry(() => import("./components/admin/AdminRoleRoute"));
const AdminLayout = lazyWithRetry(() => import("./components/admin/AdminLayout"));
const AdminOverview = lazyWithRetry(() => import("./pages/admin/AdminOverview"));
const AdminUsers = lazyWithRetry(() => import("./pages/admin/AdminUsers"));
const AdminSupport = lazyWithRetry(() => import("./pages/admin/AdminSupport"));
const AdminOrders = lazyWithRetry(() => import("./pages/admin/AdminOrders"));
const AdminHealth = lazyWithRetry(() => import("./pages/admin/AdminHealth"));
const AdminMonetization = lazyWithRetry(() => import("./pages/admin/AdminMonetization"));

function PageLoadingFallback() {
  return (
    <main
      role="status"
      aria-live="polite"
      className="flex min-h-screen items-center justify-center bg-gray-50 px-6 dark:bg-gray-950"
    >
      <div className="flex flex-col items-center gap-4 rounded-2xl border border-gray-200 bg-white px-10 py-8 text-center shadow-theme-sm dark:border-gray-800 dark:bg-gray-900">
        <span
          aria-hidden="true"
          className="size-9 animate-spin rounded-full border-4 border-loop-600 border-t-transparent"
        />
        <span className="text-sm font-medium text-gray-600 dark:text-gray-300">
          Loading GreenLoop…
        </span>
      </div>
    </main>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <GreenLoopStoreProvider>
        <Router>
          <ScrollToTop />
          <ErrorBoundary>
            <Suspense fallback={<PageLoadingFallback />}>
              <Routes>
              <Route element={<AdminProtectedRoute />}>
                <Route element={<AdminLayout />}>
                  <Route path="/admin" element={<Navigate to="/admin/overview" replace />} />
                  <Route path="/admin/overview" element={<AdminOverview />} />
                  <Route element={<AdminRoleRoute roles={["super_admin"]} />}><Route path="/admin/users" element={<AdminUsers />} /></Route>
                  <Route element={<AdminRoleRoute roles={["super_admin", "support_admin"]} />}><Route path="/admin/support" element={<AdminSupport />} /></Route>
                  <Route element={<AdminRoleRoute roles={["super_admin", "operations_admin"]} />}><Route path="/admin/orders" element={<AdminOrders />} /></Route>
                  <Route element={<AdminRoleRoute roles={["super_admin", "operations_admin"]} />}><Route path="/admin/health" element={<AdminHealth />} /></Route>
                  <Route element={<AdminRoleRoute roles={["super_admin", "operations_admin"]} />}><Route path="/admin/monetization" element={<AdminMonetization />} /></Route>
                </Route>
              </Route>
              {/* Experience 1 — public editorial website */}
              <Route index path="/" element={<PublicLanding />} />
              <Route path="/platform" element={<Navigate to="/app" replace />} />

              {/* Experience 2 — GreenLoop platform under AppLayout */}
              <Route element={<ProtectedRoute />}>
                <Route element={<AppLayout />}>
                  <Route path="/app" element={<WorkspaceSelector />} />

                  {/* Provider Routes */}
                  <Route path="/app/explore" element={<Explore />} />
                  <Route path="/app/dashboard" element={<Dashboard />} />
                  <Route path="/app/operations" element={<Navigate to="/app/dashboard" replace />} />
                  <Route path="/app/projects/:id" element={<ProjectDetails />} />
                  <Route path="/app/projects" element={<Projects />} />
                  <Route path="/app/materials/new" element={<NewSurvey />} />
                  <Route path="/app/materials/:id" element={<MaterialPassport />} />
                  <Route path="/app/materials" element={<Materials />} />
                  <Route path="/app/receivers" element={<Navigate to="/app/market-demand?view=receivers" replace />} />
                  <Route path="/app/allocations" element={<Allocations />} />
                  <Route path="/app/bookings-deliveries" element={<BookingsDeliveries />} />
                  <Route path="/app/orders/:orderId" element={<BookingsDeliveries />} />
                  <Route path="/app/orders" element={<BookingsDeliveries />} />
                  <Route path="/app/orders-deliveries" element={<Navigate to="/app/orders" replace />} />
                  <Route path="/app/orders-deliveries/:orderId" element={<OrderWorkspaceRedirect />} />
                  <Route path="/app/receiver/orders" element={<Navigate to="/app/orders" replace />} />
                  <Route path="/app/receiver/orders/:orderId" element={<OrderWorkspaceRedirect />} />
                  <Route path="/app/bookings" element={<Navigate to="/app/bookings-deliveries" replace />} />
                  <Route path="/app/deliveries" element={<Navigate to="/app/bookings-deliveries" replace />} />
                  <Route path="/app/verification" element={<Verification />} />
                  <Route path="/app/reports" element={<Navigate to="/app/dashboard" replace />} />
                  <Route path="/app/market-demand" element={<Navigate to="/app/explore" replace />} />
                  <Route path="/app/auctions" element={<Auctions />} />
                  <Route path="/app/negotiations" element={<NegotiationInbox />} />
                  <Route path="/app/negotiations/:offerId" element={<NegotiationPage />} />
                  <Route path="/app/negotiation/:offerId" element={<OfferNegotiationRedirect />} />
                  <Route path="/app/negotiation" element={<Navigate to="/app/negotiations" replace />} />
                  <Route path="/app/profile" element={<Profile />} />
                  <Route path="/app/support" element={<Support />} />
                  <Route path="/app/settings" element={<Settings />} />
                  <Route path="/app/audit-trail" element={<AuditTrail />} />
                  <Route path="/app/assistant" element={<ProcurementAssistantPage />} />
                  <Route path="/app/procurement" element={<Navigate to="/app/receiver/overview" replace />} />
                  <Route path="/settings" element={<Navigate to="/app/settings" replace />} />
                  <Route path="/profile" element={<Navigate to="/app/profile" replace />} />

                  {/* Receiver Routes */}
                  <Route path="/app/receiver/assistant" element={<ProcurementAssistantPage />} />
                  <Route path="/app/receiver/overview" element={<ReceiverOverview />} />
                  <Route path="/app/receiver/demand" element={<Navigate to="/app/receiver/overview" replace />} />
                  <Route path="/app/receiver/cart" element={<ReceiverCart />} />
                  <Route path="/app/receiver/checkout" element={<ReceiverCheckout />} />
                  <Route path="/app/receiver/checkout/confirmation" element={<ReceiverCheckoutConfirmation />} />
                  <Route path="/app/receiver/providers/:materialId" element={<ProviderMaterialDetails />} />
                  <Route path="/app/receiver/passports/:materialId/negotiate" element={<PassportOfferStartPage />} />
                  <Route path="/app/receiver/providers" element={<Navigate to="/app/receiver/overview" replace />} />
                  <Route path="/app/receiver/inventory" element={<ReceiverInventory />} />
                  <Route path="/app/receiver/capacity" element={<Navigate to="/app/receiver/overview" replace />} />
                  <Route path="/app/receiver/incoming-requests" element={<Navigate to="/app/receiver/overview" replace />} />
                  <Route path="/app/receiver/incoming" element={<Navigate to="/app/receiver/overview" replace />} />
                  <Route path="/app/receiver/deliveries" element={<Navigate to="/app/bookings-deliveries" replace />} />
                  <Route path="/app/receiver/verification" element={<ReceiverVerificationPage />} />
                </Route>
              </Route>

              {/* Public Phone UPI Payment Approval */}
              <Route path="/pay/:reference" element={<PhonePaymentApproval />} />

              {/* Zero-Login Transporter / Driver Magic Web Link */}
              <Route path="/t/:token" element={<DriverTransporterView />} />
              <Route path="/t" element={<DriverTransporterView />} />
              <Route path="/driver/:token" element={<DriverTransporterView />} />

              {/* Auth */}
              <Route path="/sign-in" element={<SignIn />} />
              <Route path="/sign-up" element={<SignUp />} />
              <Route path="/forgot-password" element={<ForgotPassword />} />
              <Route path="/reset-password" element={<Navigate to="/forgot-password" replace />} />
              <Route path="/onboarding" element={<Onboarding />} />

              {/* Fallback */}
              <Route path="*" element={<NotFound />} />
            </Routes>
          </Suspense>
          </ErrorBoundary>
        </Router>
      </GreenLoopStoreProvider>
    </AuthProvider>
  );
}
