/**
 * "Мөнгө хаашаа явах вэ?": the 2027 state budget law's own tables, typed from its final text
 * (эцсийн найруулга, approved 2026-11-13) on d.parliament.mn (Dec 2026, the owner asked why /budget
 * did not show what goes where). Amounts are сая ₮ exactly as the law prints them. A law's figures do
 * not change, so there is no sync and no database row (`tests/budget-law.test.ts` checks every sum).
 *
 * Article 6.1's 36 rows add up to 30 463 122.0 while article 7 states the state budget's spending as
 * 29 938 969.7; the law does not explain the 524 152.3 gap, so the page says so instead of hiding it.
 * The investment project list (annex 2) is not published in its final form yet: not shown.
 */

export const LAW_SOURCE = {
  label: "УИХ · 2027 оны төсвийн тухай хууль, эцсийн найруулга",
  url: "https://d.parliament.mn/tusul/e2ce7745-9966-414d-bd53-e9df85b4e2d2",
} as const;

/** A budget governor's spending (article 6.1), сая ₮. */
export interface Governor {
  /** Row number in the law. */
  no: number;
  /** The budget governor as the law names them. */
  name: string;
  total: number;
  current: number;
  capital: number;
  /** Spending financed from foreign loans and aid (only the Minister of Finance). */
  foreign?: number;
  /** Of current spending: loan interest (only the Minister of Finance). */
  interest?: number;
}

/** One aimag or the capital, сая ₮: support from the state budget (art. 14), revenue it sends to
 *  the state budget (art. 15), transfer to its Local Development Fund (art. 16). */
export interface LocalRow {
  name: string;
  support?: number;
  toCentre?: number;
  localFund?: number;
}

export const SPENDING: Governor[] = [
  {
    no: 1,
    name: "Монгол Улсын Ерөнхийлөгчийн Тамгын газрын дарга",
    total: 33_052.3,
    current: 32_802.3,
    capital: 250.0,
  },
  {
    no: 2,
    name: "Монгол Улсын Их Хурлын дарга",
    total: 176_909.7,
    current: 169_211.7,
    capital: 7_698.0,
  },
  {
    no: 3,
    name: "Монгол Улсын Ерөнхий сайд",
    total: 459_079.7,
    current: 382_619.1,
    capital: 76_460.6,
  },
  {
    no: 4,
    name: "Монгол Улсын Үндсэн хуулийн цэцийн дарга",
    total: 10_153.9,
    current: 7_341.4,
    capital: 2_812.5,
  },
  {
    no: 5,
    name: "Улсын дээд шүүхийн Ерөнхий шүүгч",
    total: 31_429.6,
    current: 28_929.6,
    capital: 2_500.0,
  },
  {
    no: 6,
    name: "Шүүхийн ерөнхий зөвлөлийн дарга",
    total: 331_410.2,
    current: 288_987.6,
    capital: 42_422.6,
  },
  {
    no: 7,
    name: "Хүний эрхийн Үндэсний Комиссын дарга",
    total: 19_087.6,
    current: 12_635.8,
    capital: 6_451.8,
  },
  {
    no: 8,
    name: "Улсын ерөнхий прокурор",
    total: 159_481.2,
    current: 141_710.8,
    capital: 17_770.4,
  },
  {
    no: 9,
    name: "Монгол Улсын Үндэсний аюулгүй байдлын зөвлөлийн нарийн бичгийн дарга",
    total: 49_679.0,
    current: 49_679.0,
    capital: 0.0,
  },
  {
    no: 10,
    name: "Монгол Улсын Ерөнхий аудитор",
    total: 67_019.8,
    current: 60_719.9,
    capital: 6_299.9,
  },
  {
    no: 11,
    name: "Авлигатай тэмцэх газрын дарга",
    total: 68_199.9,
    current: 66_569.0,
    capital: 1_630.9,
  },
  {
    no: 12,
    name: "Санхүүгийн зохицуулах хорооны дарга",
    total: 23_036.2,
    current: 23_036.2,
    capital: 0.0,
  },
  {
    no: 13,
    name: "Төрийн албаны зөвлөлийн дарга",
    total: 15_373.7,
    current: 15_373.7,
    capital: 0.0,
  },
  {
    no: 14,
    name: "Үндэсний статистикийн хорооны дарга",
    total: 29_965.8,
    current: 29_965.8,
    capital: 0.0,
  },
  {
    no: 15,
    name: "Сонгуулийн ерөнхий хорооны дарга",
    total: 105_374.0,
    current: 76_169.7,
    capital: 29_204.3,
  },
  {
    no: 16,
    name: "Цагаатгах ажлыг удирдан зохион байгуулах улсын комиссын дарга",
    total: 1_165.9,
    current: 1_165.9,
    capital: 0.0,
  },
  {
    no: 17,
    name: "Шүүхийн сахилгын хорооны дарга",
    total: 6_326.8,
    current: 6_326.8,
    capital: 0.0,
  },
  {
    no: 18,
    name: "Монгол Улсын Тэргүүн Шадар сайд бөгөөд Эдийн засаг, хөгжлийн сайд",
    total: 200_066.1,
    current: 158_634.9,
    capital: 41_431.2,
  },
  {
    no: 19,
    name: "Монгол Улсын Шадар сайд",
    total: 487_767.3,
    current: 406_471.4,
    capital: 81_295.9,
  },
  {
    no: 20,
    name: "Монгол Улсын Шадар сайд",
    total: 7_437.9,
    current: 7_437.9,
    capital: 0.0,
  },
  {
    no: 21,
    name: "Монгол Улсын сайд, Засгийн газрын Хэрэг эрхлэх газрын дарга",
    total: 145_170.9,
    current: 86_308.1,
    capital: 58_862.8,
  },
  {
    no: 22,
    name: "Гадаад харилцааны сайд",
    total: 219_908.5,
    current: 214_030.1,
    capital: 5_878.4,
  },
  {
    no: 23,
    name: "Сангийн сайд",
    total: 5_111_254.3,
    current: 3_273_415.5,
    capital: 84_300.3,
    foreign: 1_753_538.5,
    interest: 1_572_696.8,
  },
  {
    no: 24,
    name: "Хууль зүй, дотоод хэргийн сайд",
    total: 1_913_200.6,
    current: 1_814_311.5,
    capital: 98_889.1,
  },
  {
    no: 25,
    name: "Аж үйлдвэр, эрдэс баялгийн сайд",
    total: 115_349.0,
    current: 70_049.0,
    capital: 45_300.0,
  },
  {
    no: 26,
    name: "Батлан хамгаалахын сайд",
    total: 1_072_830.7,
    current: 936_785.1,
    capital: 136_045.6,
  },
  {
    no: 27,
    name: "Байгаль орчин, уур амьсгалын өөрчлөлтийн сайд",
    total: 267_980.3,
    current: 238_746.4,
    capital: 29_233.9,
  },
  {
    no: 28,
    name: "Боловсролын сайд",
    total: 7_106_346.3,
    current: 6_178_268.2,
    capital: 928_078.1,
  },
  {
    no: 29,
    name: "Гэр бүл, хөдөлмөр, нийгмийн хамгааллын сайд",
    total: 6_222_806.0,
    current: 6_143_043.2,
    capital: 79_762.8,
  },
  {
    no: 30,
    name: "Зам, тээврийн сайд",
    total: 1_017_075.4,
    current: 21_471.3,
    capital: 995_604.1,
  },
  {
    no: 31,
    name: "Соёл, спорт, аялал жуулчлал, залуучуудын сайд",
    total: 770_722.7,
    current: 450_989.6,
    capital: 319_733.1,
  },
  {
    no: 32,
    name: "Хот байгуулалт, барилга, орон сууцжуулалтын сайд",
    total: 432_252.7,
    current: 54_215.8,
    capital: 378_036.9,
  },
  {
    no: 33,
    name: "Хүнс, хөдөө аж ахуй, хөнгөн үйлдвэрийн сайд",
    total: 576_230.1,
    current: 487_996.0,
    capital: 88_234.1,
  },
  {
    no: 34,
    name: "Цахим хөгжил, инновац, харилцаа холбооны сайд",
    total: 77_647.7,
    current: 59_157.6,
    capital: 18_490.1,
  },
  {
    no: 35,
    name: "Эрчим хүчний сайд",
    total: 479_025.4,
    current: 217_666.5,
    capital: 261_358.9,
  },
  {
    no: 36,
    name: "Эрүүл мэндийн сайд",
    total: 2_653_304.8,
    current: 2_388_707.5,
    capital: 264_597.3,
  },
];

export const LOCAL: LocalRow[] = [
  { name: "Архангай", support: 37_309.9, localFund: 13_539.2 },
  { name: "Баян-Өлгий", support: 20_019.7, localFund: 14_160.1 },
  { name: "Баянхонгор", support: 30_050.9, localFund: 28_162.0 },
  { name: "Булган", support: 15_045.9, localFund: 13_497.9 },
  { name: "Говь-Алтай", support: 14_616.3, localFund: 27_023.2 },
  { name: "Дорноговь", toCentre: 16_648.3, localFund: 47_287.8 },
  { name: "Дорнод", toCentre: 441.1, localFund: 36_234.1 },
  { name: "Дундговь", support: 24_391.7, localFund: 18_644.5 },
  { name: "Завхан", support: 51_969.4, localFund: 15_822.2 },
  { name: "Өвөрхангай", support: 25_365.8, localFund: 16_207.6 },
  { name: "Өмнөговь", toCentre: 1_564_329.3, localFund: 57_097.9 },
  { name: "Сүхбаатар", support: 12_939.8, localFund: 27_268.6 },
  { name: "Сэлэнгэ", toCentre: 12_007.2, localFund: 31_523.4 },
  { name: "Төв", toCentre: 3_166.0, localFund: 31_073.7 },
  { name: "Увс", support: 50_323.0, localFund: 16_871.6 },
  { name: "Ховд", support: 27_733.4, localFund: 25_793.0 },
  { name: "Хөвсгөл", support: 61_360.7, localFund: 19_081.8 },
  { name: "Хэнтий", support: 27_737.5, localFund: 25_771.3 },
  { name: "Дархан-Уул", toCentre: 11_822.1, localFund: 17_811.9 },
  { name: "Улаанбаатар", toCentre: 420_488.9, localFund: 57_737.0 },
  { name: "Орхон", toCentre: 106_752.5, localFund: 39_138.6 },
  { name: "Говьсүмбэр", support: 9_941.2, localFund: 8_004.5 },
];

/** Totals and single figures the law states, сая ₮. */
export const LAW_2027 = {
  /** Art. 7: the state budget's spending. */
  expenditure: 29_938_969.7,
  /** Art. 4: balanced revenue. */
  revenue: 25_933_633.1,
  /** Art. 8: investment projects financed by the state budget. */
  investment: 3_956_500.8,
  /** Art. 9: put into the Fiscal Stability Fund in 2027; its balance on 2026-08-28. */
  stabilityFund: 483_750.8,
  stabilityFundBalance: 2_940_080.3,
  /** Art. 10.1: new external and domestic borrowing, at most. */
  newBorrowing: 2_488_826.6,
  /** Art. 10.2: foreign project loans, at most. */
  projectLoans: 3_857_327.1,
  /** Art. 11: principal repaid on government debt. */
  principal: 5_987_216.4,
  /** Art. 12: government guarantees, at most. */
  guarantees: 6_400_000.0,
  /** Totals printed under the tables of articles 14, 15 and 16. */
  supportTotal: 408_805.1,
  toCentreTotal: 2_135_655.4,
  localFundTotal: 587_751.8,
} as const;

/** The 36 rows of article 6.1 added up (сая ₮). */
export function spendingSum(): number {
  return Math.round(SPENDING.reduce((s, g) => s + g.total, 0) * 10) / 10;
}

/** How far article 6.1's rows exceed article 7's total (сая ₮); the law does not say why. */
export function spendingGap(): number {
  return Math.round((spendingSum() - LAW_2027.expenditure) * 10) / 10;
}

/** A governor's name without "Монгол Улсын", with the law's row number when two rows share a name. */
export function governorLabel(g: Governor): string {
  const name = g.name.replace(/^Монгол Улсын\s+/u, "");
  const twins = SPENDING.filter((o) => o.name === g.name).length > 1;
  return twins ? `${name} (хуулийн ${g.no}-р мөр)` : name;
}

/** Rows from the largest; ties keep the law's order. */
export function bySpending(): Governor[] {
  return [...SPENDING].sort((a, b) => b.total - a.total || a.no - b.no);
}

/** Places that send revenue to the state budget first (largest first), then the others in the law's order. */
export function localRows(): LocalRow[] {
  const senders = LOCAL.filter((r) => r.toCentre).sort(
    (a, b) => b.toCentre! - a.toCentre!,
  );
  return [...senders, ...LOCAL.filter((r) => !r.toCentre)];
}
