/*
 * ============================================================
 *  PTIR Taxi System — Seed de Dados de Teste
 * ============================================================
 *
 *  CONTAS DISPONÍVEIS APÓS SEED
 *  ─────────────────────────────────────────────────────────
 *  Tipo           NIF          Password        Badge
 *  ─────────────────────────────────────────────────────────
 *  Admin puro     999999999    admin123        —
 *  Admin puro     888888888    admin456        — (feminino)
 *  Gestor puro    200000001    gestor456       —
 *  Gestor+Driver  200000002    pedro123        dual-role
 *  Motorista puro 100000010    joaquim123      —
 *  Motorista puro 100000011    marta123        —
 *  Driver+Pax     123456789    carlos123       dual-role
 *  Admin+Drv+Pax  777777777    allroles123     triple-role
 *  Admin+Gest+Drv+Pax 200000003 luisa123      all-role
 *  Passageiro     100000002    ana123          —
 *  Passageiro     100000003    bruno123        —
 *  Passageiro     100000004    carla123        —
 *  Passageiro     100000005    diana123        —
 * ============================================================
 */

const Taxi      = require('./models/Taxi');
const Driver    = require('./models/Driver');
const Passenger = require('./models/Passenger');
const Admin     = require('./models/Admin');
const Manager   = require('./models/Manager');
const Ride      = require('./models/Ride');
const Turn      = require('./models/Turn');
const Refuel    = require('./models/Refuel');
const Invoice   = require('./models/Invoice');
const User      = require('./models/User');
const { generateInvoiceForRide } = require('./services/invoiceService');
const { hashPassword } = require('./utils/password');

const cleanDB = async () => {
  await Promise.allSettled([
    Invoice.deleteMany({}),
    Ride.deleteMany({}),
    Turn.deleteMany({}),
    Refuel.deleteMany({}),
    Taxi.deleteMany({}),
    User.deleteMany({})
  ]);
};

const seedDB = async ({ force = false } = {}) => {
  const [userCount, taxiCount, turnCount, rideCount, refuelCount, invoiceCount] = await Promise.all([
    User.countDocuments(),
    Taxi.countDocuments(),
    Turn.countDocuments(),
    Ride.countDocuments(),
    Refuel.countDocuments(),
    Invoice.countDocuments()
  ]);

  const alreadySeeded = userCount > 0 && taxiCount > 0 && turnCount > 0
    && rideCount > 0 && refuelCount > 0 && invoiceCount > 0;

  if (alreadySeeded && !force) {
    console.log('BD já tem dados. A ignorar seed (usa FORCE_SEED=true para forçar).');
    return;
  }

  if (!force && (userCount > 0 || taxiCount > 0)) {
    console.log('BD tem dados parciais. A limpar antes de repovoar...');
  }

  console.log('A iniciar limpeza e repovoamento da BD...');
  await cleanDB();
  console.log('BD limpa. A criar novos dados...');

  try {

    // =====================================================================
    //  TÁXIS
    // =====================================================================

    const taxiA = await Taxi.create({
      matricula: 'AA-00-BB',
      marca: 'Tesla',
      modelo: 'Model 3',
      anoCompra: 2024,
      tipo_motor: 'elétrico',
      nivel_conforto: 'luxuoso'
    });

    const taxiB = await Taxi.create({
      matricula: '11-CC-22',
      marca: 'Toyota',
      modelo: 'Corolla',
      anoCompra: 2021,
      tipo_motor: 'combustão',
      nivel_conforto: 'básico'
    });

    const taxiC = await Taxi.create({
      matricula: '33-DD-44',
      marca: 'Mercedes',
      modelo: 'EClass',
      anoCompra: 2023,
      tipo_motor: 'combustão',
      nivel_conforto: 'luxuoso'
    });

    const taxiD = await Taxi.create({
      matricula: '55-EE-66',
      marca: 'Renault',
      modelo: 'Zoe',
      anoCompra: 2022,
      tipo_motor: 'elétrico',
      nivel_conforto: 'básico'
    });

    console.log('Táxis criados (4).');

    // =====================================================================
    //  ADMINS PUROS
    // =====================================================================

    await Admin.create({
      nome: 'Administrador Geral',
      nif: '999999999',
      genero: 'masculino',
      email: 'admin@ptirtaxi.pt',
      passwordHash: await hashPassword('admin123')
    });

    await Admin.create({
      nome: 'Sofia Administradora',
      nif: '888888888',
      genero: 'feminino',
      email: 'sofia.admin@ptirtaxi.pt',
      passwordHash: await hashPassword('admin456')
    });

    console.log('Admins puros criados (2).');

    // =====================================================================
    //  GESTORES PUROS
    // =====================================================================

    await Manager.create({
      nome: 'Ana Gestora',
      nif: '200000001',
      genero: 'feminino',
      email: 'ana.gestora@ptirtaxi.pt',
      passwordHash: await hashPassword('gestor456')
    });

    console.log('Gestores puros criados (1).');

    // =====================================================================
    //  UTILIZADOR DUAL-ROLE: Gestor + Motorista
    //  Login: NIF 200000002 / pedro123  →  role=gestor, roles=[gestor,driver]
    // =====================================================================

    const pedroHash = await hashPassword('pedro123');

    const driverPedro = await Driver.create({
      nome: 'Pedro Gestor-Motorista',
      nif: '200000002',
      genero: 'masculino',
      email: 'pedro.gestor@ptirtaxi.pt',
      anoNascimento: 1990,
      morada: {
        rua: 'Rua Cidade de Cardiff',
        lote: '3',
        codigoPostal: '1800-082',
        cidade: 'Lisboa',
        longitude: -9.1120,
        latitude: 38.7490
      },
      numeroCartaConducao: 'L-20002',
      passwordHash: pedroHash
    });

    await Manager.create({
      nome: 'Pedro Gestor-Motorista',
      nif: '200000002',
      genero: 'masculino',
      email: 'pedro.gestor@ptirtaxi.pt',
      passwordHash: pedroHash
    });

    console.log('Utilizador dual-role Gestor+Motorista criado (Pedro).');

    // =====================================================================
    //  UTILIZADOR TRIPLE-ROLE: Admin + Motorista + Passageiro
    //  Login: NIF 777777777 / allroles123  →  role=admin, roles=[admin,driver,passenger]
    // =====================================================================

    const ricardoHash = await hashPassword('allroles123');

    const driverRicardo = await Driver.create({
      nome: 'Ricardo Multifuncional',
      nif: '777777777',
      genero: 'masculino',
      email: 'ricardo@ptirtaxi.pt',
      anoNascimento: 1988,
      morada: {
        rua: 'Praça do Comércio',
        lote: '1',
        codigoPostal: '1100-148',
        cidade: 'Lisboa',
        longitude: -9.1366,
        latitude: 38.7077
      },
      numeroCartaConducao: 'L-77777',
      passwordHash: ricardoHash
    });

    const passengerRicardo = await Passenger.create({
      nome: 'Ricardo Multifuncional',
      nif: '777777777',
      genero: 'masculino',
      email: 'ricardo@ptirtaxi.pt',
      passwordHash: ricardoHash
    });

    await Admin.create({
      nome: 'Ricardo Multifuncional',
      nif: '777777777',
      genero: 'masculino',
      email: 'ricardo.admin@ptirtaxi.pt',
      passwordHash: ricardoHash
    });

    console.log('Utilizador triple-role Admin+Motorista+Passageiro criado (Ricardo).');

    // =====================================================================
    //  UTILIZADOR ALL-ROLE / QUAD-ROLE: Admin + Gestor + Motorista + Passageiro
    //  Login: NIF 200000003 / luisa123  →  role=admin, roles=[admin,gestor,driver,passenger]
    // =====================================================================

    const luisaHash = await hashPassword('luisa123');

    const driverLuisa = await Driver.create({
      nome: 'Luísa Tudo-em-Um',
      nif: '200000003',
      genero: 'feminino',
      email: 'luisa@ptirtaxi.pt',
      anoNascimento: 1992,
      morada: {
        rua: 'Avenida de Roma',
        lote: '50',
        codigoPostal: '1700-345',
        cidade: 'Lisboa',
        longitude: -9.1370,
        latitude: 38.7430
      },
      numeroCartaConducao: 'L-20003',
      passwordHash: luisaHash
    });

    const passengerLuisa = await Passenger.create({
      nome: 'Luísa Tudo-em-Um',
      nif: '200000003',
      genero: 'feminino',
      email: 'luisa@ptirtaxi.pt',
      passwordHash: luisaHash
    });

    await Admin.create({
      nome: 'Luísa Tudo-em-Um',
      nif: '200000003',
      genero: 'feminino',
      email: 'luisa.admin@ptirtaxi.pt',
      passwordHash: luisaHash
    });

    await Manager.create({
      nome: 'Luísa Tudo-em-Um',
      nif: '200000003',
      genero: 'feminino',
      email: 'luisa.gestora@ptirtaxi.pt',
      passwordHash: luisaHash
    });

    console.log('Utilizador all-role Admin+Gestor+Motorista+Passageiro criado (Luísa).');

    // =====================================================================
    //  MOTORISTAS PUROS
    // =====================================================================

    const driverCarlos = await Driver.create({
      nome: 'Carlos Motorista',
      nif: '123456789',
      genero: 'masculino',
      email: 'carlos@ptirtaxi.pt',
      anoNascimento: 1985,
      morada: {
        rua: 'Rua do ISEL',
        lote: '10',
        codigoPostal: '1950-062',
        cidade: 'Lisboa',
        longitude: -9.1175,
        latitude: 38.7561
      },
      numeroCartaConducao: 'L-99999',
      passwordHash: await hashPassword('carlos123')
    });

    const driverJoaquim = await Driver.create({
      nome: 'Joaquim Motorista',
      nif: '100000010',
      genero: 'masculino',
      email: 'joaquim@ptirtaxi.pt',
      anoNascimento: 2000,
      morada: {
        rua: 'Rua da FCUL',
        lote: '8',
        codigoPostal: '1749-016',
        cidade: 'Lisboa',
        longitude: -9.1604,
        latitude: 38.7565
      },
      numeroCartaConducao: 'L-12345',
      passwordHash: await hashPassword('joaquim123')
    });

    const driverMarta = await Driver.create({
      nome: 'Marta Condutora',
      nif: '100000011',
      genero: 'feminino',
      email: 'marta@ptirtaxi.pt',
      anoNascimento: 1994,
      morada: {
        rua: 'Avenida Rovisco Pais',
        lote: '1',
        codigoPostal: '1049-001',
        cidade: 'Lisboa',
        longitude: -9.1399,
        latitude: 38.7367
      },
      numeroCartaConducao: 'L-54321',
      passwordHash: await hashPassword('marta123')
    });

    console.log('Motoristas puros criados (3).');

    // =====================================================================
    //  PASSAGEIROS
    //  Carlos (123456789) é também motorista → dual-role driver+passenger
    // =====================================================================

    const passengerCarlos = await Passenger.create({
      nome: 'Carlos Motorista',
      nif: '123456789',
      genero: 'masculino',
      email: 'carlos@ptirtaxi.pt',
      passwordHash: await hashPassword('carlos123')
    });

    const passengerAna = await Passenger.create({
      nome: 'Ana Passageira',
      nif: '100000002',
      email: 'ana@email.com',
      passwordHash: await hashPassword('ana123')
    });

    const passengerBruno = await Passenger.create({
      nome: 'Bruno Cliente',
      nif: '100000003',
      email: 'bruno@email.com',
      passwordHash: await hashPassword('bruno123')
    });

    const passengerCarla = await Passenger.create({
      nome: 'Carla Utente',
      nif: '100000004',
      email: 'carla@email.com',
      passwordHash: await hashPassword('carla123')
    });

    const passengerDiana = await Passenger.create({
      nome: 'Diana Passageira',
      nif: '100000005',
      email: 'diana@email.com',
      passwordHash: await hashPassword('diana123')
    });

    console.log('Passageiros criados (5 + 1 dual-role Carlos + Ricardo e Luísa multi-role).');

    // =====================================================================
    //  TURNOS PASSADOS (Março–Abril 2026)
    // =====================================================================

    // Carlos – taxiA (manhã de 31 Mar)
    const turnCarlos = await Turn.create({
      driver: driverCarlos._id,
      taxi: taxiA._id,
      dataInicio: new Date('2026-03-31T07:00:00.000Z'),
      dataFim:    new Date('2026-03-31T15:00:00.000Z')
    });

    // Carlos – taxiA (tarde/noite de 30 Mar)
    const turnCarlosEvening = await Turn.create({
      driver: driverCarlos._id,
      taxi: taxiA._id,
      dataInicio: new Date('2026-03-30T14:00:00.000Z'),
      dataFim:    new Date('2026-03-30T22:00:00.000Z')
    });

    // Joaquim – taxiB (31 Mar)
    const turnJoaquim = await Turn.create({
      driver: driverJoaquim._id,
      taxi: taxiB._id,
      dataInicio: new Date('2026-03-31T08:00:00.000Z'),
      dataFim:    new Date('2026-03-31T16:00:00.000Z')
    });

    // Marta – taxiC (31 Mar)
    const turnMarta = await Turn.create({
      driver: driverMarta._id,
      taxi: taxiC._id,
      dataInicio: new Date('2026-03-31T09:00:00.000Z'),
      dataFim:    new Date('2026-03-31T17:00:00.000Z')
    });

    // Pedro (gestor+driver) – taxiD (1 Apr)
    const turnPedro = await Turn.create({
      driver: driverPedro._id,
      taxi: taxiD._id,
      dataInicio: new Date('2026-04-01T08:00:00.000Z'),
      dataFim:    new Date('2026-04-01T16:00:00.000Z')
    });

    // Luísa (quad-role como driver) – taxiB (2 Apr)
    const turnLuisa = await Turn.create({
      driver: driverLuisa._id,
      taxi: taxiB._id,
      dataInicio: new Date('2026-04-02T10:00:00.000Z'),
      dataFim:    new Date('2026-04-02T18:00:00.000Z')
    });

    // Ricardo (triple-role como driver) – taxiC (3 Apr)
    const turnRicardo = await Turn.create({
      driver: driverRicardo._id,
      taxi: taxiC._id,
      dataInicio: new Date('2026-04-03T09:00:00.000Z'),
      dataFim:    new Date('2026-04-03T17:00:00.000Z')
    });

    // =====================================================================
    //  TURNOS FUTUROS (Agosto 2026 — agendados por gestores)
    // =====================================================================

    await Turn.create({
      driver: driverCarlos._id,
      taxi: taxiA._id,
      dataInicio: new Date('2026-08-10T07:00:00.000Z'),
      dataFim:    new Date('2026-08-10T15:00:00.000Z')
    });

    await Turn.create({
      driver: driverJoaquim._id,
      taxi: taxiB._id,
      dataInicio: new Date('2026-08-10T08:00:00.000Z'),
      dataFim:    new Date('2026-08-10T16:00:00.000Z')
    });

    await Turn.create({
      driver: driverPedro._id,
      taxi: taxiD._id,
      dataInicio: new Date('2026-08-15T07:00:00.000Z'),
      dataFim:    new Date('2026-08-15T15:00:00.000Z')
    });

    await Turn.create({
      driver: driverMarta._id,
      taxi: taxiC._id,
      dataInicio: new Date('2026-08-15T09:00:00.000Z'),
      dataFim:    new Date('2026-08-15T17:00:00.000Z')
    });

    console.log('Turnos criados (7 passados + 4 futuros = 11 total).');

    // =====================================================================
    //  VIAGENS
    // =====================================================================

    // 1. CONCLUÍDA — Ana, Carlos, taxiA, turnCarlos
    const ride1 = await Ride.create({
      passenger:  [passengerAna._id],
      driver:     driverCarlos._id,
      acceptedBy: driverCarlos._id,
      taxi:       taxiA._id,
      turn:       turnCarlos._id,
      origin: {
        rua: 'Rua Elias Garcia', lote: '45',
        cidade: 'Amadora', longitude: -9.2308, latitude: 38.7521
      },
      destination: {
        rua: 'Avenida da Liberdade', lote: '110',
        cidade: 'Lisboa', longitude: -9.1427, latitude: 38.7169
      },
      status: 'completed', preco: 15.50, km: 12.3, n_pessoas: 1,
      horarioInicio: new Date('2026-03-31T09:00:00.000Z'),
      horarioFim:    new Date('2026-03-31T09:25:00.000Z')
    });

    // 2. ACEITE — Bruno + Carla, Joaquim, taxiB, turnJoaquim
    await Ride.create({
      passenger:  [passengerBruno._id, passengerCarla._id],
      driver:     driverJoaquim._id,
      acceptedBy: driverJoaquim._id,
      taxi:       taxiB._id,
      turn:       turnJoaquim._id,
      origin: {
        rua: 'Avenida Marechal Teixeira Rebelo', lote: '12',
        cidade: 'Odivelas', longitude: -9.1847, latitude: 38.7922
      },
      destination: {
        rua: 'Alameda dos Oceanos', lote: '1',
        cidade: 'Lisboa', longitude: -9.0952, latitude: 38.7633
      },
      status: 'accepted', preco: 21.80, km: 18.4, n_pessoas: 2,
      horarioInicio: new Date('2026-03-31T10:15:00.000Z')
    });

    // 3. EM CURSO — Ana, Carlos, taxiA, turnCarlos
    await Ride.create({
      passenger:  [passengerAna._id],
      driver:     driverCarlos._id,
      acceptedBy: driverCarlos._id,
      taxi:       taxiA._id,
      turn:       turnCarlos._id,
      origin: {
        rua: 'Avenida Dom João II', lote: '1',
        cidade: 'Lisboa', longitude: -9.0956, latitude: 38.7637
      },
      destination: {
        rua: 'Rua Augusta', lote: '2',
        cidade: 'Lisboa', longitude: -9.1370, latitude: 38.7077
      },
      status: 'ongoing', preco: 13.70, km: 10.2, n_pessoas: 1,
      horarioInicio: new Date('2026-03-31T10:45:00.000Z')
    });

    // 4. PENDENTE — Diana (sem motorista) — disponível para qualquer motorista aceitar
    await Ride.create({
      passenger: [passengerDiana._id],
      origin: {
        rua: 'Avenida Luísa Todi', lote: '8',
        cidade: 'Setúbal', longitude: -8.8957, latitude: 38.5244
      },
      destination: {
        rua: 'Praça Almirante Reis Leite', lote: '1',
        cidade: 'Almada', longitude: -9.1578, latitude: 38.6757
      },
      status: 'pending', preco: 11.20, km: 9.7, n_pessoas: 1
    });

    // 5. PENDENTE — Carlos como passageiro (demonstra dual-role driver+passenger)
    await Ride.create({
      passenger: [passengerCarlos._id],
      origin: {
        rua: 'Avenida 25 de Abril', lote: '3',
        cidade: 'Cascais', longitude: -9.4197, latitude: 38.6979
      },
      destination: {
        rua: 'Praça do Marquês de Pombal', lote: '1',
        cidade: 'Lisboa', longitude: -9.1499, latitude: 38.7223
      },
      status: 'pending', preco: 18.50, km: 31.2, n_pessoas: 1
    });

    // 6. CONCLUÍDA (3 pax) — Ana + Bruno + Carla, Carlos, taxiA, turnCarlosEvening
    const ride6 = await Ride.create({
      passenger:  [passengerAna._id, passengerBruno._id, passengerCarla._id],
      driver:     driverCarlos._id,
      acceptedBy: driverCarlos._id,
      taxi:       taxiA._id,
      turn:       turnCarlosEvening._id,
      origin: {
        rua: 'Rua da Ferraria', lote: '20',
        cidade: 'Sintra', longitude: -9.3942, latitude: 38.7978
      },
      destination: {
        rua: 'Avenida Marginal', lote: '5',
        cidade: 'Cascais', longitude: -9.4213, latitude: 38.6965
      },
      status: 'completed', preco: 28.40, km: 23.1, n_pessoas: 3,
      horarioInicio: new Date('2026-03-30T17:10:00.000Z'),
      horarioFim:    new Date('2026-03-30T17:55:00.000Z')
    });

    // 7. CONCLUÍDA — Diana, Marta, taxiC, turnMarta
    const ride7 = await Ride.create({
      passenger:  [passengerDiana._id],
      driver:     driverMarta._id,
      acceptedBy: driverMarta._id,
      taxi:       taxiC._id,
      turn:       turnMarta._id,
      origin: {
        rua: 'Aeroporto de Lisboa', lote: 'Terminal 1',
        cidade: 'Lisboa', longitude: -9.1354, latitude: 38.7742
      },
      destination: {
        rua: 'Rua da Ferraria', lote: '20',
        cidade: 'Sintra', longitude: -9.3942, latitude: 38.7978
      },
      status: 'completed', preco: 32.10, km: 26.5, n_pessoas: 1,
      horarioInicio: new Date('2026-03-31T10:00:00.000Z'),
      horarioFim:    new Date('2026-03-31T10:45:00.000Z')
    });

    // 8. CONCLUÍDA — Luísa como passageira (all-role), Pedro como motorista
    const ride8 = await Ride.create({
      passenger:  [passengerLuisa._id],
      driver:     driverPedro._id,
      acceptedBy: driverPedro._id,
      taxi:       taxiD._id,
      turn:       turnPedro._id,
      origin: {
        rua: 'Avenida 25 de Abril', lote: '3',
        cidade: 'Cascais', longitude: -9.4197, latitude: 38.6979
      },
      destination: {
        rua: 'Avenida Fontes Pereira de Melo', lote: '10',
        cidade: 'Lisboa', longitude: -9.1477, latitude: 38.7290
      },
      status: 'completed', preco: 25.00, km: 33.0, n_pessoas: 1,
      horarioInicio: new Date('2026-04-01T09:15:00.000Z'),
      horarioFim:    new Date('2026-04-01T10:10:00.000Z')
    });

    // 9. PENDENTE — Bruno sem motorista atribuído (segundo pendente disponível)
    await Ride.create({
      passenger: [passengerBruno._id],
      origin: {
        rua: 'Rua Elias Garcia', lote: '2',
        cidade: 'Amadora', longitude: -9.2308, latitude: 38.7521
      },
      destination: {
        rua: 'Avenida da República', lote: '15',
        cidade: 'Lisboa', longitude: -9.1423, latitude: 38.7357
      },
      status: 'pending', preco: 9.80, km: 8.2, n_pessoas: 1
    });

    // 10. CONCLUÍDA — Ricardo como passageiro (triple-role), Luísa como motorista
    const ride10 = await Ride.create({
      passenger:  [passengerRicardo._id],
      driver:     driverLuisa._id,
      acceptedBy: driverLuisa._id,
      taxi:       taxiB._id,
      turn:       turnLuisa._id,
      origin: {
        rua: 'Rua da Ferraria', lote: '5',
        cidade: 'Sintra', longitude: -9.3942, latitude: 38.7978
      },
      destination: {
        rua: 'Praça do Comércio', lote: '1',
        cidade: 'Lisboa', longitude: -9.1366, latitude: 38.7077
      },
      status: 'completed', preco: 22.50, km: 30.0, n_pessoas: 1,
      horarioInicio: new Date('2026-04-02T11:00:00.000Z'),
      horarioFim:    new Date('2026-04-02T11:50:00.000Z')
    });

    // 11. ACEITE — Carla + Diana, Ricardo como motorista, taxiC, turnRicardo
    await Ride.create({
      passenger:  [passengerCarla._id, passengerDiana._id],
      driver:     driverRicardo._id,
      acceptedBy: driverRicardo._id,
      taxi:       taxiC._id,
      turn:       turnRicardo._id,
      origin: {
        rua: 'Rua Augusto Gil', lote: '7',
        cidade: 'Lisboa', longitude: -9.1480, latitude: 38.7260
      },
      destination: {
        rua: 'Avenida Berna', lote: '26',
        cidade: 'Lisboa', longitude: -9.1528, latitude: 38.7395
      },
      status: 'accepted', preco: 8.50, km: 6.8, n_pessoas: 2,
      horarioInicio: new Date('2026-04-03T10:00:00.000Z')
    });

    // 12. CONCLUÍDA — Ana + Diana, Marta, taxiC, turnMarta (segundo ride de Marta)
    const ride12 = await Ride.create({
      passenger:  [passengerAna._id, passengerDiana._id],
      driver:     driverMarta._id,
      acceptedBy: driverMarta._id,
      taxi:       taxiC._id,
      turn:       turnMarta._id,
      origin: {
        rua: 'Rua Braancamp', lote: '1',
        cidade: 'Lisboa', longitude: -9.1502, latitude: 38.7253
      },
      destination: {
        rua: 'Terminal Rodoviário', lote: '1',
        cidade: 'Setúbal', longitude: -8.8981, latitude: 38.5234
      },
      status: 'completed', preco: 38.50, km: 48.0, n_pessoas: 2,
      horarioInicio: new Date('2026-03-31T12:30:00.000Z'),
      horarioFim:    new Date('2026-03-31T13:45:00.000Z')
    });

    console.log('Viagens criadas (12 total: 5 concluídas, 2 aceites, 1 em curso, 3 pendentes, 1 aceite).');

    // =====================================================================
    //  ABASTECIMENTOS
    // =====================================================================

    // Joaquim — taxiB (Gasolina)
    await Refuel.create({
      taxi: taxiB._id, driver: driverJoaquim._id, turn: turnJoaquim._id,
      tipo_combustivel: 'Gasolina',
      quantidade: 42, custo_total: 78.90, quilometragem_atual: 68420,
      data: new Date('2026-03-31T15:30:00.000Z')
    });

    // Carlos — taxiA (Eletricidade, início de turno)
    await Refuel.create({
      taxi: taxiA._id, driver: driverCarlos._id, turn: turnCarlos._id,
      tipo_combustivel: 'Eletricidade',
      quantidade: 55, custo_total: 16.50, quilometragem_atual: 22150,
      data: new Date('2026-03-31T07:15:00.000Z')
    });

    // Carlos — taxiA (segundo carregamento, turno da noite anterior)
    await Refuel.create({
      taxi: taxiA._id, driver: driverCarlos._id, turn: turnCarlosEvening._id,
      tipo_combustivel: 'Eletricidade',
      quantidade: 48, custo_total: 14.40, quilometragem_atual: 22080,
      data: new Date('2026-03-30T14:10:00.000Z')
    });

    // Marta — taxiC (Gasóleo)
    await Refuel.create({
      taxi: taxiC._id, driver: driverMarta._id, turn: turnMarta._id,
      tipo_combustivel: 'Gasóleo',
      quantidade: 60, custo_total: 96.00, quilometragem_atual: 48720,
      data: new Date('2026-03-31T09:10:00.000Z')
    });

    // Pedro — taxiD (Eletricidade)
    await Refuel.create({
      taxi: taxiD._id, driver: driverPedro._id, turn: turnPedro._id,
      tipo_combustivel: 'Eletricidade',
      quantidade: 38, custo_total: 11.40, quilometragem_atual: 15310,
      data: new Date('2026-04-01T08:05:00.000Z')
    });

    // Luísa — taxiB (Gasolina)
    await Refuel.create({
      taxi: taxiB._id, driver: driverLuisa._id, turn: turnLuisa._id,
      tipo_combustivel: 'Gasolina',
      quantidade: 35, custo_total: 65.45, quilometragem_atual: 69100,
      data: new Date('2026-04-02T10:05:00.000Z')
    });

    // Joaquim — taxiB (segundo abastecimento, mais antigo)
    await Refuel.create({
      taxi: taxiB._id, driver: driverJoaquim._id,
      tipo_combustivel: 'Gasolina',
      quantidade: 50, custo_total: 93.50, quilometragem_atual: 68200,
      data: new Date('2026-03-28T08:30:00.000Z')
    });

    console.log('Abastecimentos criados (7 total).');

    // =====================================================================
    //  FATURAS (apenas para viagens CONCLUÍDAS)
    // =====================================================================

    await generateInvoiceForRide(ride1,  { tipo_fatura: 'Simplificada', data: new Date('2026-03-31T09:25:00.000Z') });
    await generateInvoiceForRide(ride6,  { tipo_fatura: 'Completa',     data: new Date('2026-03-30T17:55:00.000Z') });
    await generateInvoiceForRide(ride7,  { tipo_fatura: 'Simplificada', data: new Date('2026-03-31T10:45:00.000Z') });
    await generateInvoiceForRide(ride8,  { tipo_fatura: 'Simplificada', data: new Date('2026-04-01T10:10:00.000Z') });
    await generateInvoiceForRide(ride10, { tipo_fatura: 'Completa',     data: new Date('2026-04-02T11:50:00.000Z') });
    await generateInvoiceForRide(ride12, { tipo_fatura: 'Completa',     data: new Date('2026-03-31T13:45:00.000Z') });

    console.log('Faturas geradas (6 total).');
    console.log('');
    console.log('✅ BD populada com sucesso. Resumo:');
    console.log('   4 táxis | 5 admins/gestores multi-role | 3 motoristas puros | 5 passageiros puros');
    console.log('   11 turnos (7 passados, 4 futuros) | 12 viagens | 7 abastecimentos | 6 faturas');
    console.log('');
    console.log('   Badges na consola:');
    console.log('   dual-role   → Carlos (driver+passenger) e Pedro (gestor+driver)');
    console.log('   triple-role → Ricardo (admin+driver+passenger)');
    console.log('   all-role    → Luísa (admin+gestor+driver+passenger)');

  } catch (error) {
    console.error('Erro ao popular BD:', error.message);
    console.error('A limpar dados parciais para permitir nova tentativa...');
    await cleanDB();
    throw error;
  }
};

module.exports = seedDB;

if (require.main === module) {
  require('dotenv').config();
  const mongoose = require('mongoose');
  const connectDB = require('./config/db');

  connectDB()
    .then(() => seedDB({ force: true }))
    .then(() => mongoose.disconnect())
    .then(() => console.log('Seed finalizado com sucesso.'))
    .catch(err => {
      console.error('Erro no seed:', err.message);
      process.exitCode = 1;
    });
}
