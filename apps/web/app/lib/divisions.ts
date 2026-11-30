const NAMES = ["One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"];

/** "Division Two": the same names the API gives divisions (league/divisions.ts). */
export const divisionName = (n: number) => `Division ${NAMES[n - 1] ?? n}`;
