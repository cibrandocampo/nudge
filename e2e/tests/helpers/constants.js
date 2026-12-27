// Canonical names of every fixture row. Specs MUST go through `SEED.*`
// instead of hardcoding strings — that way, renaming a routine or lot
// in `backend/apps/core/management/commands/seed.py` only requires an
// edit here, not in every spec.

const SHARED_PASSWORD = process.env.DEMO_USERS_PASSWORD ?? 'change-me'

export const SEED = {
  admin: {
    username: process.env.E2E_USERNAME ?? 'admin',
    // Login is email-based (T193+). The bootstrap admin's email is ADMIN_EMAIL
    // (defaults to admin@example.com); override via E2E_ADMIN_EMAIL if needed.
    email: process.env.E2E_ADMIN_EMAIL ?? 'admin@example.com',
    // The bootstrap admin has no name, so `loginAs` completes the one-time
    // onboarding with "Admin User" — its deterministic display name thereafter.
    name: 'Admin User',
    password: process.env.E2E_PASSWORD ?? '',
  },
  // `name` is the display name (first + last) that the UI renders post-T197
  // — share modals and contact rows show this, never the username.
  user1: { username: 'cibran', email: 'cibran@nudge.test', name: 'Cibrán Docampo', password: SHARED_PASSWORD },
  user2: { username: 'maria', email: 'maria@nudge.test', name: 'María García', password: SHARED_PASSWORD },
  user3: { username: 'laura', email: 'laura@nudge.test', name: 'Laura Vázquez', password: SHARED_PASSWORD },
  // Two sign-ups that wait for an administrator; nerea came from the fake provider.
  waiting: {
    nerea: { username: 'nerea', email: 'nerea@nudge.test' },
    xoan: { username: 'xoan', email: 'xoan@nudge.test' },
  },
  unfinished: { email: 'antia@nudge.test', name: 'Antía Lema' },
  deactivated: { email: 'brais@nudge.test', name: 'Brais Souto' },
  routines: {
    takeVitaminD: 'Take Vitamin D',
    changePumpCannula: 'Change pump cannula',
    replaceGlucoseSensor: 'Replace glucose sensor',
    takeAntihistamine: 'Take antihistamine',
    changeBritaFilter: 'Change Brita filter',
    fertilizeOrchid: 'Fertilize orchid',
    waterCactus: 'Water cactus',
    iplHairRemoval: 'IPL hair removal',
    descaleCoffeeMachine: 'Descale coffee machine',
    takeBirthControl: 'Take birth control pill',
    // On the Emadine bottle (container stock): never consumes, offers the gauge.
    eyeDrops: 'Eye drops',
  },
  stocks: {
    hidroferol: 'Hidroferol drops',
    pumpCannulas: 'Insulin pump cannulas',
    glucoseSensors: 'Glucose monitor sensors',
    ibuprofen: 'Ibuprofen 600mg',
    paracetamol: 'Paracetamol 1g',
    ebastine: 'Ebastine',
    biodramina: 'Biodramina',
    britaFilter: 'Brita filter cartridges',
    orchidFertilizer: 'Orchid fertilizer',
    descalerTablets: 'Descaler tablets',
    birthControlPills: 'Birth control pills',
    metformin: 'Metformin 850mg',
    fastInsulin: 'Fast-acting insulin',
    // Bottle products (container stocks, docs/plans/container-stocks.md).
    emadine: 'Emadine eye drops',
    avancort: 'Avancort nasal spray',
    // One unit per pack: consumed by lot, then serial (T258, serial-choice.spec.js).
    cgmSensors: 'CGM sensors',
  },
  // Regulatory data the seed applies from recorded AEMPS answers (T111).
  // `officialName` is the medicine name CIMA writes (the name offer proposes
  // it); `cn` is the 6-digit national code. Only fastInsulin has the offer
  // pending, so only a spec that answers it may open that stock.
  regulatory: {
    fastInsulin: {
      cn: '728514',
      officialName: 'FIASP 100 UNIDADES/ML PUMPCART SOLUCION INYECTABLE EN CARTUCHO',
      supplyProblem: true,
      nameOfferPending: true,
    },
    hidroferol: {
      cn: '934554',
      officialName: 'HIDROFEROL 0,1 mg/ml GOTAS ORALES EN SOLUCION',
      safetyNotices: 2,
    },
    ibuprofen: {
      cn: '661426',
      officialName: 'IBUPROFENO CINFA 600 mg COMPRIMIDOS RECUBIERTOS CON PELICULA EFG',
    },
    // A bottle product (one sealed) with no period after opening yet: the
    // container offer (2 months once opened) is pending. Only containers.spec answers it.
    avancort: { cn: '765607', containerOfferPending: true, shelfLifeSentence: 'Tras la apertura: 2 meses.' },
  },
  // The Emadine bottle product: one sealed bottle (EMA-1), two open — "Home" at
  // 3/4 and an unnamed one on Reserve, 4 days from its discard-by date.
  containers: {
    emadine: { sealed: 1, home: { label: 'Home', level: 3 }, reserve: { level: 0 } },
  },
  // user1's categories in their seeded `display_order` (seed.py `_create_groups`).
  groupsUser1: ['Diabetes', 'Home', 'Medicine cabinet', 'Travel'],
  // Stocks the seed pins for user1, so every run starts with the Destacados
  // section on screen. A pinned product renders twice (Destacados + its
  // group) — locate it with `.first()` or scope it to a section.
  pinnedForUser1: ['metformin', 'hidroferol', 'pumpCannulas'],
  lots: {
    // Hidroferol — multi-lot (2 with a lot number + 1 without). HID-A is the FEFO front.
    HIDROFEROL_NEAR: 'HID-A',
    HIDROFEROL_FAR: 'HID-B',
    HIDROFEROL_NO_SN_EXPIRY_DAYS: 60,
    // Ebastine — 3 lots, FEFO order.
    EBASTINE_LOTS: ['EBA-1', 'EBA-2', 'EBA-3'],
    // Glucose sensors is the MIXED stock (T127): SEN-OLD expired, SEN-NEW valid.
    GLUCOSE_SENSOR: 'SEN-OLD',
    GLUCOSE_SENSOR_VALID: 'SEN-NEW',
    // Single-lot stocks.
    PUMP_CANNULA: 'CAN-A',
    IBUPROFEN_NEAR: 'IBU-1',
    IBUPROFEN_FAR: 'IBU-2',
    PARACETAMOL: 'PCT-2028',
    // One lot, two boxes (T127): the full one is older, the opened one goes first.
    PARACETAMOL_FULL_BOX: { serial: 'P7K2Q9M4XA', quantity: 20 },
    PARACETAMOL_OPENED_BOX: { serial: 'P7K2Q9M5XB', quantity: 8 },
    // Metformin lots offered by the picker (MET-A holds three serialised boxes).
    METFORMIN_LOTS: ['MET-A', 'MET-B', 'MET-C'],
    BIRTH_CONTROL: 'BCP-2026',
    // CGM sensors: CGM-A holds three serialized sensors plus one without a
    // serial; CGM-B a single sensor. The first serial is the consumption order's.
    CGM: { A: 'CGM-A', A_SERIALS: ['CGM0000A01', 'CGM0000A02', 'CGM0000A03'], B: 'CGM-B', B_SERIAL: 'CGM0000B01' },
  },
  expectedStates: {
    // Routines with zero history → `is_due()` short-circuits to True.
    neverStarted: ['iplHairRemoval'],
    // Routines whose last entry sits inside the cycle.
    upcoming: ['fertilizeOrchid', 'replaceGlucoseSensor', 'descaleCoffeeMachine'],
    // Routines whose last entry is past the interval.
    overdue: ['takeVitaminD'],
    // Routines whose linked stock is empty (Done button disabled).
    blocked: ['changePumpCannula'],
  },
}

// Backward compatibility with specs written before the SEED refactor.
export const CREDS = SEED.admin
