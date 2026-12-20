export function requireAuthentication(authService) {
  return (req, _res, context) => {
    req.user = authService.authenticate(req);
    context.user = req.user;
    return req.user;
  };
}

export function optionalAuthentication(authService) {
  return (req, _res, context) => {
    try {
      req.user = authService.authenticate(req);
    } catch {
      req.user = null;
    }
    context.user = req.user;
    return req.user;
  };
}
