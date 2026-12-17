// Reads what a person types or pastes into the year and author boxes in the forms people actually copy them in, and turns it into what the file stores: a four-digit year, and a BibTeX name list ("Surname, Given and Surname, Given"). Only the editors call these, on the way in; nothing here reads a stored value.

import { splitNames } from "./names.mjs";

// The same window meta-edit's year check allows; a number outside it is not read as a year at all, so "page 1234 of 2021" still finds 2021.
const YEAR = /(?<!\d)(1[5-9]\d\d|20\d\d)(?!\d)/;
// Bounds every scan below on a pasted value.
const MAX_INPUT_LEN = 20000;

/** The year in a typed or pasted date: "2021", "2021-03-04", "4 March 2021", "Mar 2021", "03/04/2021", "20210304", or null when there's no year in it (an empty value included). Only the year is kept, so a day-month order never matters. */
export function yearFromInput(raw) {
  const text = String(raw ?? "").slice(0, 200).trim();
  if (!text) return null;
  // A compact yyyymmdd stamp has no separator for the pattern above to stop at.
  const compact = /^(\d{4})\d{4}$/.exec(text);
  if (compact) return YEAR.test(compact[1]) ? compact[1] : null;
  const match = YEAR.exec(text);
  return match ? match[1] : null;
}

// One name written "Surname AB" (Vancouver, as PubMed and many reference lists give it): the family name, then up to three capital initials with no stops.
const VANCOUVER = /^(.+?)\s+([A-Z]{1,3})$/u;
const ET_AL = /,?\s*(?:et\.?\s*al\.?|and\s+others)\s*$/iu;

/** One name, tidied: "Smith JA" becomes "Smith, J. A.", anything else is kept as written (BibTeX reads "Given Surname" and "Surname, Given" alike). */
function tidyName(name) {
  const trimmed = name.replace(/\s+/g, " ").trim();
  const vancouver = VANCOUVER.exec(trimmed);
  if (vancouver && !vancouver[1].includes(",")) {
    return `${vancouver[1]}, ${[...vancouver[2]].map((c) => `${c}.`).join(" ")}`;
  }
  return trimmed;
}

/**
 * The people in a typed or pasted author list, one string per person, read from whichever of these forms it is in:
 * - BibTeX: "Smith, John and Doe, Jane" (also with "&")
 * - one per line, or separated by semicolons: "Smith, John; Doe, Jane"
 * - commas between whole names: "John Smith, Jane Doe", "Smith JA, Doe J"
 * - commas between surnames and given names alike: "Smith, John, Doe, Jane"
 * A single "Smith, John" stays one person. A trailing "et al." becomes BibTeX's "others".
 */
export function namesFromInput(raw) {
  let text = String(raw ?? "").slice(0, MAX_INPUT_LEN).trim();
  if (!text) return [];
  let others = false;
  if (ET_AL.test(text)) {
    others = true;
    text = text.replace(ET_AL, "").trim();
  }
  let names;
  if (/[;\n]/.test(text) || /\s&\s/.test(text)) {
    names = text.split(/\s*(?:[;\n]|\s&\s)\s*/u);
  } else if (/\sand\s/iu.test(text)) {
    names = splitNames(text);
  } else {
    names = splitByCommas(text);
  }
  names = names.map(tidyName).filter((name) => name && name !== ",");
  if (others) names.push("others");
  return names;
}

/** A list with no "and", semicolon or line break: commas either separate the people or sit inside each one, which the shape of the parts tells apart. */
function splitByCommas(text) {
  const parts = text.split(",").map((part) => part.trim()).filter(Boolean);
  if (parts.length <= 1) return parts;
  const multiWord = (part) => /\s/.test(part);
  // "John Smith, Jane Doe" or "Smith JA, Doe J": every part a whole name. Two parts where the second is only initials ("Smith, J. A.") are one person, so that needs more than one word in the first part too.
  if (parts.every(multiWord) && !(parts.length === 2 && isInitials(parts[1]))) {
    return parts;
  }
  // "Smith, John, Doe, Jane": single-word surnames and given names, in pairs.
  if (parts.length > 2 && parts.length % 2 === 0 && !parts.some(hasVancouverInitials)) {
    const pairs = [];
    for (let i = 0; i < parts.length; i += 2) pairs.push(`${parts[i]}, ${parts[i + 1]}`);
    return pairs;
  }
  // Anything else ("Smith, John" or a shape this can't tell) is left as one name, as BibTeX itself would read it; the editor's preview shows how it was read.
  return [text];
}

const isInitials = (part) => /^(?:[A-Z]\.?\s*){1,4}$/u.test(part);
const hasVancouverInitials = (part) => VANCOUVER.test(part);

/** The author or editor list as the file stores it: the people joined with " and ". */
export function nameListFromInput(raw) {
  return namesFromInput(raw).join(" and ");
}

/** The stored name list as an editor shows it: one person after another, separated by semicolons, which reads more plainly than BibTeX's "and" and goes back in unchanged. */
export function nameListForEditing(stored) {
  return splitNames(stored).join("; ");
}
