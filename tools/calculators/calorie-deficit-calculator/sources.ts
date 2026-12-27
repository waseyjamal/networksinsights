// The published figures behind Calorie Deficit Calculator. Each was read at its source on the date
// below; the page lists them. Change a figure only together with its source.

export const READ_ON = "2026-12-23";

export const SOURCES = [
  {
    name: "Mifflin and others, 1990: the equation for energy used at rest, from 498 adults aged 19 to 78",
    url: "https://doi.org/10.1093/ajcn/51.2.241",
  },
  {
    name: "FAO, WHO and UNU, Human energy requirements: the activity levels",
    url: "https://www.fao.org/4/y5686e/y5686e07.htm",
  },
  {
    name: "2013 AHA/ACC/TOS guideline: daily intakes of 1,200 to 1,500 for women and 1,500 to 1,800 for men",
    url: "https://pmc.ncbi.nlm.nih.gov/articles/PMC5819889/",
  },
  {
    name: "CDC: a gradual pace of about 1 to 2 pounds a week",
    url: "https://www.cdc.gov/healthy-weight-growth/losing-weight/index.html",
  },
  {
    name: "Hall and Chow, 2013: why 3,500 calories per pound overestimates weight loss",
    url: "https://pmc.ncbi.nlm.nih.gov/articles/PMC3859816/",
  },
  {
    name: "CDC: an adult BMI below 18.5 is underweight",
    url: "https://www.cdc.gov/bmi/adult-calculator/bmi-categories.html",
  },
] as const;

/** The ages of the people the equation was made from. */
export const MIN_AGE = 19;
export const MAX_AGE = 78;

/** The low end of the guideline's daily intakes: no target goes below it. */
export const LEAST_INTAKE = { female: 1200, male: 1500 } as const;

/** Adults below this BMI are underweight. */
export const LEAST_BMI = 18.5;

/** Calories stored in a pound of body fat, about. */
export const KCAL_PER_POUND = 3500;

/**
 * Activity levels as multiples of the energy used at rest. The report gives 1.40 to 1.69 for a
 * sedentary or light lifestyle, 1.70 to 1.99 for an active or moderately active one and 2.00 to 2.40
 * for a vigorous one; the figures here are the start of the first range and the middle of each.
 */
export const ACTIVITY = [
  { id: "sitting", label: "Sitting most of the day", level: 1.4 },
  { id: "light", label: "Light: some walking, a job without physical effort", level: 1.55 },
  { id: "active", label: "Active: on your feet, or regular exercise", level: 1.85 },
  { id: "vigorous", label: "Vigorous: hours of hard work or sport", level: 2.2 },
] as const;

export type ActivityId = (typeof ACTIVITY)[number]["id"];

/** Paces in pounds a week, up to the top of the CDC's range. */
export const PACES = [0.5, 1, 1.5, 2] as const;
