// The canonical version of this file is reference-manager/bib-core/src/latex.mjs; literature-pdf-bibtex-downloader holds a read-only copy at src/latex.mjs. Change the canonical version only, then copy it by hand over every copy; a copy is never changed on its own, so suggest the change for the canonical version, which decides. Decode the LaTeX conventions registrar BibTeX and some publisher meta tags use for non-ASCII text, into plain Unicode. esc() strips backslashes and braces before anything reaches disk, which corrupted real data on the way: "Schr{\"o}dinger" became "Schr"odinger". Decoding at the parse boundary resolves it, because by the time esc() runs there is no backslash left. NOT A SECURITY BOUNDARY. It is a fidelity transform and may emit characters meaningful to BibTeX; esc() remains the last gate. The bounds below exist so untrusted input cannot make the decode expensive, not to make it safe.

import { balancedSpan } from "./bibtex-syntax.mjs";
import { MAX_FIELD_VALUE_LEN } from "./bib-render.mjs";

// Decoding more than can ever be written is work thrown away, so the write cap IS the input cap, imported rather than restated.
const MAX_INPUT_LEN = MAX_FIELD_VALUE_LEN;
// Bounds nesting through readCommand/readArgument as well as decode(): those once carried `depth` unchanged, so ~4,000 chained commands blew the stack.
const MAX_DEPTH = 16;

/** Combining marks, keyed by the LaTeX accent command. */
const ACCENTS = new Map(
  Object.entries({
    "`": "̀",
    "'": "́",
    "^": "̂",
    '"': "̈",
    "~": "̃",
    "=": "̄",
    ".": "̇",
    u: "̆",
    v: "̌",
    H: "̋",
    r: "̊",
    c: "̧",
    k: "̨",
    d: "̣",
    b: "̱",
    t: "͡",
  }),
);

/** Standalone glyph commands (\ss, \o, \l, ...). */
const GLYPHS = new Map(
  Object.entries({
    ss: "ß",
    SS: "SS",
    ae: "æ",
    AE: "Æ",
    oe: "œ",
    OE: "Œ",
    aa: "å",
    AA: "Å",
    o: "ø",
    O: "Ø",
    l: "ł",
    L: "Ł",
    i: "ı",
    j: "ȷ",
    th: "þ",
    TH: "Þ",
    dh: "ð",
    DH: "Ð",
    dj: "đ",
    DJ: "Đ",
    ng: "ŋ",
    NG: "Ŋ",
    copyright: "©",
    pounds: "£",
    dag: "†",
    ddag: "‡",
    S: "§",
    P: "¶",
    ldots: "…",
    dots: "…",
    textellipsis: "…",
    textendash: "–",
    textemdash: "—",
    textquoteleft: "‘",
    textquoteright: "’",
    textquotedblleft: "“",
    textquotedblright: "”",
    textregistered: "®",
    texttrademark: "™",
    textdegree: "°",
    deg: "°",
    textbullet: "•",
    textperiodcentered: "·",
    // bib-render's TEX_ESCAPES writes a typed ~ and ^ as these, so without them neither reads back.
    textasciitilde: "~",
    textasciicircum: "^",
    // Math operators and relations that turn up in titles.
    pm: "±",
    mp: "∓",
    times: "×",
    div: "÷",
    cdot: "·",
    ast: "∗",
    leq: "≤",
    le: "≤",
    geq: "≥",
    ge: "≥",
    neq: "≠",
    ne: "≠",
    approx: "≈",
    sim: "∼",
    simeq: "≃",
    equiv: "≡",
    propto: "∝",
    infty: "∞",
    partial: "∂",
    nabla: "∇",
    sum: "∑",
    prod: "∏",
    int: "∫",
    sqrt: "√",
    angle: "∠",
    perp: "⊥",
    parallel: "∥",
    rightarrow: "→",
    to: "→",
    leftarrow: "←",
    leftrightarrow: "↔",
    Rightarrow: "⇒",
    Leftarrow: "⇐",
    Leftrightarrow: "⇔",
    in: "∈",
    notin: "∉",
    subset: "⊂",
    subseteq: "⊆",
    cup: "∪",
    cap: "∩",
    forall: "∀",
    exists: "∃",
    prime: "′",
    circ: "∘",
    bullet: "∙",
    // Greek, lower and upper case.
    alpha: "α",
    beta: "β",
    gamma: "γ",
    delta: "δ",
    epsilon: "ε",
    varepsilon: "ε",
    zeta: "ζ",
    eta: "η",
    theta: "θ",
    vartheta: "ϑ",
    iota: "ι",
    kappa: "κ",
    lambda: "λ",
    mu: "μ",
    nu: "ν",
    xi: "ξ",
    pi: "π",
    rho: "ρ",
    sigma: "σ",
    varsigma: "ς",
    tau: "τ",
    upsilon: "υ",
    phi: "φ",
    varphi: "φ",
    chi: "χ",
    psi: "ψ",
    omega: "ω",
    Gamma: "Γ",
    Delta: "Δ",
    Theta: "Θ",
    Lambda: "Λ",
    Xi: "Ξ",
    Pi: "Π",
    Sigma: "Σ",
    Upsilon: "Υ",
    Phi: "Φ",
    Psi: "Ψ",
    Omega: "Ω",
  }),
);

/** Escaped punctuation: the backslash goes, the character stays. */
const ESCAPED_PUNCTUATION = new Set(["&", "%", "$", "#", "_", "{", "}"]);

const SUPERSCRIPTS = new Map(
  Object.entries({
    0: "⁰",
    1: "¹",
    2: "²",
    3: "³",
    4: "⁴",
    5: "⁵",
    6: "⁶",
    7: "⁷",
    8: "⁸",
    9: "⁹",
    "+": "⁺",
    "-": "⁻",
    "=": "⁼",
    "(": "⁽",
    ")": "⁾",
    n: "ⁿ",
    i: "ⁱ",
  }),
);

const SUBSCRIPTS = new Map(
  Object.entries({
    0: "₀",
    1: "₁",
    2: "₂",
    3: "₃",
    4: "₄",
    5: "₅",
    6: "₆",
    7: "₇",
    8: "₈",
    9: "₉",
    "+": "₊",
    "-": "₋",
    "=": "₌",
    "(": "₍",
    ")": "₎",
    a: "ₐ",
    e: "ₑ",
    i: "ᵢ",
    o: "ₒ",
    x: "ₓ",
    n: "ₙ",
  }),
);

/** Attach a combining mark to the first character of `base`, then compose. `\i`/`\j` exist only to carry an accent, so restore the dotted forms first or NFC has nothing to compose against ("ı" + diaeresis never becomes "ï"). */
function applyAccent(base, mark) {
  if (!base) return "";
  const restored = base.replace(/^ı/, "i").replace(/^ȷ/, "j");
  const chars = Array.from(restored);
  return (chars[0] + mark + chars.slice(1).join("")).normalize("NFC");
}

/** Read the argument of a command starting at `i`: either a braced group or a single character (which may itself be a command, as in `\"{\i}` / `\"\i`). @returns {{ value: string, next: number }} */
function readArgument(text, i, depth) {
  let j = i;
  while (j < text.length && text[j] === " ") j++;
  if (j >= text.length) return { value: "", next: j };
  // Enforced here, not only in decode(): the command paths never reach it.
  if (depth > MAX_DEPTH) return { value: "", next: text.length };

  if (text[j] === "{") {
    const group = balancedSpan(text, j);
    if (!group)
      return { value: decode(text.slice(j + 1), depth + 1), next: text.length };
    return { value: decode(group.body, depth + 1), next: group.end + 1 };
  }
  if (text[j] === "\\") return readCommand(text, j, depth);
  return { value: text[j], next: j + 1 };
}

/** Decode the command beginning at the backslash at index `i`. @returns {{ value: string, next: number }} */
function readCommand(text, i, depth) {
  const j = i + 1;
  if (j >= text.length) return { value: "", next: j };

  const letters = /[A-Za-z]/.test(text[j])
    ? text.slice(j).match(/^[A-Za-z]+/)[0]
    : "";

  if (!letters) {
    const symbol = text[j];
    if (ACCENTS.has(symbol)) {
      const arg = readArgument(text, j + 1, depth + 1);
      return {
        value: applyAccent(arg.value, ACCENTS.get(symbol)),
        next: arg.next,
      };
    }
    if (ESCAPED_PUNCTUATION.has(symbol)) return { value: symbol, next: j + 1 };
    if (symbol === "\\") return { value: " ", next: j + 1 }; // line break
    if (symbol === " ") return { value: " ", next: j + 1 }; // forced space
    if (symbol === "-" || symbol === "/") return { value: "", next: j + 1 }; // hints
    return { value: symbol, next: j + 1 };
  }

  let next = j + letters.length;
  // A letter command swallows the whitespace that terminates it.
  const skipTrailingSpace = () => {
    while (next < text.length && text[next] === " ") next++;
  };

  if (GLYPHS.has(letters)) {
    // `\ss{}` is the same as `\ss ` -- drop an immediately following empty group.
    if (text.slice(next, next + 2) === "{}") next += 2;
    else skipTrailingSpace();
    return { value: GLYPHS.get(letters), next };
  }

  if (ACCENTS.has(letters)) {
    const arg = readArgument(text, next, depth + 1);
    return {
      value: applyAccent(arg.value, ACCENTS.get(letters)),
      next: arg.next,
    };
  }

  // An address is set verbatim, so a "_" or "~" in one is itself, not a subscript or a space; \href's stays beside the text it links.
  if ((letters === "url" || letters === "href") && text[next] === "{") {
    const address = balancedSpan(text, next);
    if (address && letters === "url") {
      return { value: address.body, next: address.end + 1 };
    }
    if (address) {
      const label = readArgument(text, address.end + 1, depth + 1);
      return { value: `${label.value} (${address.body})`, next: label.next };
    }
  }

  // Everything else -- a styling wrapper (\textbf, \emph, \mathrm) or a command we simply do not know: drop the NAME but keep any braced argument, so an unrecognized wrapper never silently deletes the text it wraps. Both cases want exactly this, so there is deliberately no list of known-styling commands; one would have to come back only if unknown commands ever stopped keeping their argument.
  if (text[next] === "{") return readArgument(text, next, depth + 1);
  skipTrailingSpace();
  return { value: "", next };
}

/** Read a `^`/`_` script argument and map it to Unicode where one exists. */
function readScript(text, i, table, depth) {
  const arg = readArgument(text, i, depth);
  const chars = Array.from(arg.value);
  const mapped = chars.map((c) => table.get(c));
  if (chars.length && mapped.every(Boolean)) {
    return { value: mapped.join(""), next: arg.next };
  }
  return { value: arg.value, next: arg.next };
}

/** Index of the `}` that closes each `{`, or -1 where a brace never closes. Same pairing balancedSpan produces, computed once for the whole string: asking balancedSpan per brace rescanned the remainder for every unmatched one, which is quadratic, and a page can put 4,000 characters in one meta tag and repeat the tag. A flood of stray braces cost seconds of blocked main thread on popup open. */
function braceMatches(text) {
  const closes = new Int32Array(text.length).fill(-1);
  const open = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "{") open.push(i);
    else if (text[i] === "}" && open.length) closes[open.pop()] = i;
  }
  return closes;
}

function decode(text, depth) {
  if (depth > MAX_DEPTH) return text.replace(/[\\{}$]/g, "");

  let closes = null; // built on the first group, so plain text allocates nothing
  let out = "";
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === "\\") {
      const command = readCommand(text, i, depth);
      out += command.value;
      i = command.next;
    } else if (c === "{") {
      closes ??= braceMatches(text);
      const end = closes[i];
      if (end === -1) {
        i++; // stray brace
        continue;
      }
      out += decode(text.slice(i + 1, end), depth + 1);
      i = end + 1;
    } else if (c === "}" || c === "$") {
      i++; // stray brace / math delimiter
    } else if (c === "^" || c === "_") {
      const script = readScript(
        text,
        i + 1,
        c === "^" ? SUPERSCRIPTS : SUBSCRIPTS,
        depth,
      );
      out += script.value;
      i = script.next;
    } else if (c === "~") {
      out += " "; // non-breaking space
      i++;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

/** Convert a LaTeX-encoded field value to plain Unicode. Returns '' for nullish input. Idempotent for text with no LaTeX markup. @param {unknown} value @returns {string} */
export function decodeLatex(value) {
  if (value == null) return "";
  const input = String(value).slice(0, MAX_INPUT_LEN);
  // Fast path: nothing here means anything special to LaTeX.
  if (!/[\\{}$~^_]|--|``|''/.test(input))
    return input.replace(/\s+/g, " ").trim();

  const decoded = decode(input, 0)
    .replace(/---/g, "—")
    .replace(/--/g, "–")
    .replace(/``/g, "“")
    .replace(/''/g, "”")
    .replace(/\s+/g, " ")
    .trim();
  return decoded.normalize("NFC");
}
