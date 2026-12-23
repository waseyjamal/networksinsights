// The exit rules behind NPS Calculator, read at their source on the date below; the page lists them.
// Change a figure only together with its source.

export const READ_ON = "2026-12-23";

export const SOURCES = [
  {
    name: "NPS Trust: PFRDA (Exits and Withdrawals under the National Pension System) Regulations, 2015, last amended on 16 December 2025 (regulations 3 and 4)",
    url: "https://npstrust.org.in/sites/default/files/act-and-regulations-documents/exits-and-withdrawals-under-the-national-pension-system-regulations-2015-last-amended-on-16-december-2025.pdf",
  },
] as const;

export const LAKH = 100_000;

/** The least share of the corpus, in percent, that must buy an annuity. */
export const LEAST_ANNUITY = {
  /** Retirement in the government sector: regulation 3(1)(a). */
  government: 40,
  /** Age 60, retirement or 15 years, other sectors: regulation 4(1)(a). Joined at 60 or later: 4(1)(e). */
  other: 20,
  /** Leaving before that, in either sector: regulations 3(1)(b) and 4(1)(b). */
  early: 80,
} as const;

/** Up to this corpus all of it can be taken as a lump sum. */
export const ALL_AS_LUMP = { normal: 8 * LAKH, early: 5 * LAKH, late: 12 * LAKH } as const;

/** Above ₹8 lakh and up to this corpus, a normal exit has one more choice (the next figure). */
export const MIDDLE_TOP = 12 * LAKH;

/** That choice: a lump sum of up to this, and the rest over at least six years or as an annuity. */
export const MIDDLE_LUMP = 6 * LAKH;

/** A subscriber can stay in the system up to this age. */
export const LAST_AGE = 85;

/** The age of a normal exit outside the government sector, and of a late joiner. */
export const NORMAL_AGE = 60;
