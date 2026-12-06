/** Container stocks (bottles, tubes): the open bottles' levels as the API stores them. */

/** Levels from empty to full: 0 Reserve … 4 Full. */
export const LEVELS = [0, 1, 2, 3, 4]
export const RESERVE = 0
export const FULL = 4

/** The translation key of a level's name ("Reserve", "¼", …, "Full"). */
export const levelKey = (level) => `container.level.${level}`
