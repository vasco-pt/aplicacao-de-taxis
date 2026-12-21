const { COMMON_ERRORS } = require('../constants/errorMessages');

function errorHandler(err, req, res, next) {
  console.error(err);

  if (res.headersSent) {
    return next(err);
  }

  const statusCode = err.statusCode || err.status || 500;

  return res.status(statusCode).json({
    message: statusCode >= 500
      ? COMMON_ERRORS.GENERIC_FAILURE
      : (err.message || COMMON_ERRORS.GENERIC_FAILURE)
  });
}

module.exports = errorHandler;
