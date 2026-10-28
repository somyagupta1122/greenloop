export function providerIntelligenceRoutes(controller, requireAuth) {
  return [
    { method: 'GET', path: '/api/provider/analytics', middleware: [requireAuth], controller: controller.analytics },
    { method: 'POST', path: '/api/provider/price-advice', middleware: [requireAuth], controller: controller.priceAdvice },
    { method: 'POST', path: '/api/provider/assistant', middleware: [requireAuth], controller: controller.assistant },
    { method: 'GET', path: '/api/provider/assistant/:sessionId', middleware: [requireAuth], controller: controller.session },
    { method: 'DELETE', path: '/api/provider/assistant/:sessionId', middleware: [requireAuth], controller: controller.resetSession },
  ];
}
