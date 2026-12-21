const DEFAULT_AUTH_SECRET = 'dev-secret-change-me';
const DEVELOPMENT_SECRETS = new Set([
  DEFAULT_AUTH_SECRET,
  'dev-secret-change-in-production',
  'change-this-secret'
]);

function getAuthSecret() {
  const secret = process.env.JWT_SECRET || process.env.AUTH_SECRET || DEFAULT_AUTH_SECRET;

  if (process.env.NODE_ENV === 'production' && DEVELOPMENT_SECRETS.has(secret)) {
    throw new Error('JWT_SECRET must be configured with a production-safe value.');
  }

  return secret;
}

module.exports = {
  getAuthSecret
};
