// Higher order function para validar os dados de entrada usando o Joi
const validate = (schema) => (req, res, next) => {
  // Mostrar todos os erros de validacao numa unica resposta
  const { error, value } = schema.validate(req.body, { abortEarly: false });

  if (error) {
    return res.status(400).json({
      success: false,
      message: 'Os dados enviados sao invalidos.',
      errors: error.details.map((detail) => detail.message)
    });
  }

  req.body = value;
  next();
};

module.exports = validate;
