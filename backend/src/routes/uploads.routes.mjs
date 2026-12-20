export function uploadRoutes(uploadsController, requireAuth, optionalAuth) {
  return [
    { method: 'POST', path: '/api/uploads', middleware: [requireAuth], controller: uploadsController.create },
    { method: 'GET', path: '/api/uploads/:id', middleware: [optionalAuth || requireAuth], controller: uploadsController.get },
  ];
}
