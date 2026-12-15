const authService = require('../services/auth.service');
const authorizationService = require('../services/authorization.service');
const { parseCookies } = require('./security');

async function authenticate(req, res, next) {
  const header = req.headers.authorization || "";
  const [scheme, bearerToken, extra] = header.split(" ");
  const token = scheme === 'Bearer' && !extra ? bearerToken : parseCookies(req.headers.cookie).gather_session;
  if (!token || (header && (scheme !== "Bearer" || extra))) {
    return res.status(401).json({ message: "Authentication token required" });
  }

  try {
    req.user = await authService.authenticateToken(token);
    req.authToken = token;
    next();
  } catch (error) {
    next(error);
  }
}

function allowRoles(...roles) {
  return (req, res, next) => {
    try {
      authorizationService.requireRoles(req.user, ...roles);
      next();
    } catch (error) {
      next(error);
    }
  };
}

module.exports = { authenticate, allowRoles };
