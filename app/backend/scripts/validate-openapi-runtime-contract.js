const fs = require('fs');
const path = require('path');
const YAML = require('yaml');

const HTTP_METHODS = new Set(['get', 'post', 'put', 'patch', 'delete']);

function parseArgs(argv) {
  const args = {
    baseUrl: 'http://localhost:5000',
    openapiPath: path.resolve(__dirname, '..', '..', '..', 'docs', 'openapi.yaml'),
    adminNif: '999999999',
    adminPassword: 'admin123',
    skipCertificateCheck: false
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = argv[i + 1];

    if (arg === '--base-url') {
      args.baseUrl = next;
      i += 1;
    } else if (arg === '--openapi') {
      args.openapiPath = path.resolve(next);
      i += 1;
    } else if (arg === '--admin-nif') {
      args.adminNif = next;
      i += 1;
    } else if (arg === '--admin-password') {
      args.adminPassword = next;
      i += 1;
    } else if (arg === '--skip-certificate-check') {
      args.skipCertificateCheck = true;
    } else {
      throw new Error(`Argumento desconhecido: ${arg}`);
    }
  }

  args.baseUrl = args.baseUrl.replace(/\/+$/, '');
  return args;
}

function readOpenApi(openapiPath) {
  const raw = fs.readFileSync(openapiPath, 'utf8');
  const document = YAML.parse(raw);

  if (!document || document.openapi !== '3.0.3' || !document.paths || !document.components) {
    throw new Error(`Contrato OpenAPI invalido ou incompleto: ${openapiPath}`);
  }

  return document;
}

function resolveRef(document, ref) {
  if (!ref.startsWith('#/')) {
    throw new Error(`Apenas refs locais sao suportadas neste teste: ${ref}`);
  }

  return ref
    .slice(2)
    .split('/')
    .map((part) => part.replace(/~1/g, '/').replace(/~0/g, '~'))
    .reduce((current, part) => {
      if (!current || !Object.prototype.hasOwnProperty.call(current, part)) {
        throw new Error(`Referencia OpenAPI nao encontrada: ${ref}`);
      }
      return current[part];
    }, document);
}

function getOperation(document, method, contractPath) {
  const pathItem = document.paths[contractPath];
  if (!pathItem) {
    throw new Error(`Path nao documentado no OpenAPI: ${contractPath}`);
  }

  const operation = pathItem[method.toLowerCase()];
  if (!operation || !HTTP_METHODS.has(method.toLowerCase())) {
    throw new Error(`Operacao nao documentada no OpenAPI: ${method.toUpperCase()} ${contractPath}`);
  }

  return operation;
}

function getResponseSchema(document, operation, status) {
  const responses = operation.responses || {};
  const responseSpec = responses[String(status)] || responses.default;

  if (!responseSpec) {
    const documented = Object.keys(responses).join(', ');
    throw new Error(`Status ${status} nao documentado. Status documentados: ${documented}`);
  }

  const jsonContent = responseSpec.content?.['application/json'];
  return jsonContent?.schema || null;
}

function typeOf(value) {
  if (Array.isArray(value)) return 'array';
  if (value === null) return 'null';
  return typeof value;
}

function validateSchema(document, schema, value, location, errors) {
  if (!schema) return;

  if (schema.$ref) {
    validateSchema(document, resolveRef(document, schema.$ref), value, location, errors);
    return;
  }

  if (value === null && schema.nullable) {
    return;
  }

  if (schema.enum && !schema.enum.includes(value)) {
    errors.push(`${location}: valor '${value}' nao pertence ao enum [${schema.enum.join(', ')}]`);
  }

  if (schema.type) {
    const expected = schema.type;
    const actual = typeOf(value);
    if (expected === 'integer') {
      if (typeof value !== 'number' || !Number.isInteger(value)) {
        errors.push(`${location}: esperado integer, recebido ${actual}`);
        return;
      }
    } else if (expected === 'number') {
      if (typeof value !== 'number') {
        errors.push(`${location}: esperado number, recebido ${actual}`);
        return;
      }
    } else if (actual !== expected) {
      errors.push(`${location}: esperado ${expected}, recebido ${actual}`);
      return;
    }
  }

  if (schema.type === 'object') {
    const required = schema.required || [];
    for (const field of required) {
      if (!Object.prototype.hasOwnProperty.call(value, field)) {
        errors.push(`${location}.${field}: campo obrigatorio ausente`);
      }
    }

    const properties = schema.properties || {};
    for (const [field, childSchema] of Object.entries(properties)) {
      if (Object.prototype.hasOwnProperty.call(value, field)) {
        validateSchema(document, childSchema, value[field], `${location}.${field}`, errors);
      }
    }
  }

  if (schema.type === 'array' && schema.items) {
    value.forEach((item, index) => {
      validateSchema(document, schema.items, item, `${location}[${index}]`, errors);
    });
  }
}

async function request(baseUrl, scenario, state) {
  const headers = {
    accept: 'application/json',
    ...(scenario.headers || {})
  };

  if (scenario.auth === 'admin') {
    headers.authorization = `Bearer ${state.adminToken}`;
  }

  const options = {
    method: scenario.method,
    headers
  };

  if (scenario.body) {
    headers['content-type'] = 'application/json';
    options.body = JSON.stringify(scenario.body);
  }

  const response = await fetch(`${baseUrl}${scenario.path}`, options);
  const rawBody = await response.text();
  let body = null;

  if (rawBody) {
    try {
      body = JSON.parse(rawBody);
    } catch (error) {
      throw new Error(`${scenario.name}: resposta nao e JSON valido: ${rawBody.slice(0, 200)}`);
    }
  }

  return {
    status: response.status,
    contentType: response.headers.get('content-type') || '',
    body
  };
}

function buildScenarios(adminNif, adminPassword) {
  return [
    {
      name: 'GET /api/health',
      method: 'GET',
      path: '/api/health',
      contractPath: '/api/health',
      expectedStatus: 200
    },
    {
      name: 'GET /api/auth/me sem token',
      method: 'GET',
      path: '/api/auth/me',
      contractPath: '/api/auth/me',
      expectedStatus: 401
    },
    {
      name: 'POST /api/auth/login admin seeded',
      method: 'POST',
      path: '/api/auth/login',
      contractPath: '/api/auth/login',
      expectedStatus: 200,
      body: { nif: adminNif, password: adminPassword },
      capture: (body, state) => {
        if (!body?.token) throw new Error('Login admin nao devolveu token.');
        state.adminToken = body.token;
      }
    },
    {
      name: 'GET /api/auth/me com token admin',
      method: 'GET',
      path: '/api/auth/me',
      contractPath: '/api/auth/me',
      expectedStatus: 200,
      auth: 'admin'
    },
    {
      name: 'GET /api/drivers com token admin',
      method: 'GET',
      path: '/api/drivers',
      contractPath: '/api/drivers',
      expectedStatus: 200,
      auth: 'admin'
    },
    {
      name: 'GET /api/passengers com token admin',
      method: 'GET',
      path: '/api/passengers',
      contractPath: '/api/passengers',
      expectedStatus: 200,
      auth: 'admin'
    },
    {
      name: 'GET /api/taxis com token admin',
      method: 'GET',
      path: '/api/taxis',
      contractPath: '/api/taxis',
      expectedStatus: 200,
      auth: 'admin'
    },
    {
      name: 'GET /api/rides com token admin',
      method: 'GET',
      path: '/api/rides',
      contractPath: '/api/rides',
      expectedStatus: 200,
      auth: 'admin'
    },
    {
      name: 'GET /api/users com token admin',
      method: 'GET',
      path: '/api/users',
      contractPath: '/api/users',
      expectedStatus: 200,
      auth: 'admin'
    },
    {
      name: 'GET /api/vehicle-brands com token admin',
      method: 'GET',
      path: '/api/vehicle-brands',
      contractPath: '/api/vehicle-brands',
      expectedStatus: 200,
      auth: 'admin'
    },
    {
      name: 'GET /api/vehicle-models com token admin',
      method: 'GET',
      path: '/api/vehicle-models',
      contractPath: '/api/vehicle-models',
      expectedStatus: 200,
      auth: 'admin'
    },
    {
      name: 'GET /api/invoices/me com token admin',
      method: 'GET',
      path: '/api/invoices/me',
      contractPath: '/api/invoices/me',
      expectedStatus: 403,
      auth: 'admin'
    }
  ];
}

async function validateScenario(document, baseUrl, scenario, state) {
  const operation = getOperation(document, scenario.method, scenario.contractPath);
  const responseSchema = getResponseSchema(document, operation, scenario.expectedStatus);
  const result = await request(baseUrl, scenario, state);

  if (result.status !== scenario.expectedStatus) {
    throw new Error(`${scenario.name}: status ${result.status}; esperado ${scenario.expectedStatus}. Body: ${JSON.stringify(result.body)}`);
  }

  if (responseSchema && !result.contentType.toLowerCase().includes('application/json')) {
    throw new Error(`${scenario.name}: content-type '${result.contentType}' nao e application/json.`);
  }

  const schemaErrors = [];
  validateSchema(document, responseSchema, result.body, '$', schemaErrors);
  if (schemaErrors.length > 0) {
    throw new Error(`${scenario.name}: resposta nao cumpre schema OpenAPI:\n- ${schemaErrors.join('\n- ')}`);
  }

  if (scenario.capture) {
    scenario.capture(result.body, state);
  }

  console.log(`[OK] ${scenario.name} -> ${result.status}`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  if (args.skipCertificateCheck) {
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
  }

  const document = readOpenApi(args.openapiPath);
  const scenarios = buildScenarios(args.adminNif, args.adminPassword);
  const state = {};

  console.log(`[US-00 TST.23] Contrato: ${args.openapiPath}`);
  console.log(`[US-00 TST.23] Runtime : ${args.baseUrl}`);

  for (const scenario of scenarios) {
    await validateScenario(document, args.baseUrl, scenario, state);
  }

  console.log(`[US-00 TST.23] Validado com sucesso: ${scenarios.length} cenario(s).`);
}

main().catch((error) => {
  console.error(`[US-00 TST.23] Falhou: ${error.message}`);
  process.exitCode = 1;
});
