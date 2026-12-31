/**
 * The language a person asks their assistant to write in. The setting holds a code such as "ru", and the name is
 * looked up here, so the words that reach the assistant come from this computer's own table of languages and
 * never from the setting itself.
 */

/** Codes that have a name but are no language to write in. */
const NOT_A_LANGUAGE = new Set(["und", "zxx", "mul", "mis"]);

/** A language, then an optional script and an optional region. No variants, extensions or private parts. */
const SHAPE = /^[a-z]{2,3}(-[a-z]{4})?(-([a-z]{2}|\d{3}))?$/i;

const tables = new Map<string, Intl.DisplayNames>();

/** The names of languages in `locale`. `plain`: "Portuguese (Brazil)", where the usual name is "Brazilian Portuguese". */
const names = (locale: string, plain = false) => {
  const id = `${locale} ${plain}`;
  let table = tables.get(id);
  if (!table) tables.set(id, (table = new Intl.DisplayNames([locale], { type: "language", fallback: "none", languageDisplay: plain ? "standard" : "dialect" })));
  return table;
};

/**
 * A saved or typed language as its usual code ("ru", "pt-BR", "zh-Hans"), or undefined when it isn't a language
 * this computer can name. Anything else, from a private suffix to a whole sentence, is refused.
 */
export function languageTag(value: unknown): string | undefined {
  if (typeof value !== "string" || !SHAPE.test(value)) return undefined;
  try {
    const locale = new Intl.Locale(value);
    const tag = locale.baseName;
    if (NOT_A_LANGUAGE.has(locale.language) || locale.script === "Zzzz" || locale.region === "ZZ" || !SHAPE.test(tag)) return undefined;
    return names("en").of(tag) ? tag : undefined;
  } catch {
    return undefined;
  }
}

/** The English name of a language code, such as "Russian" or "Brazilian Portuguese". */
export function languageName(value: unknown): string | undefined {
  const tag = languageTag(value);
  return tag ? names("en").of(tag) : undefined;
}

const key = (name: string | undefined) =>
  (name ?? "")
    .normalize("NFKC")
    .replace(/[\u2018\u2019\u02bb\u02bc`\u00b4]/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

const LETTERS = "abcdefghijklmnopqrstuvwxyz";

const partTables = new Map<string, Intl.DisplayNames>();

/** The names of scripts or regions in `locale`. */
const parts = (locale: string, type: "script" | "region") => {
  const id = `${locale} ${type}`;
  let table = partTables.get(id);
  if (!table) partTables.set(id, (table = new Intl.DisplayNames([locale], { type, fallback: "none" })));
  return table;
};

let regions: string[] | undefined;

/**
 * Every two-letter region, and every numbered area this computer has a name for: 419 is Latin America, 002 is
 * Africa. languageTag() takes any of them, so a name with one of them in it has to be understood too.
 */
const allRegions = () => {
  if (regions) return regions;
  const table = parts("en", "region");
  regions = [...LETTERS].flatMap((a) => [...LETTERS].map((b) => (a + b).toUpperCase()));
  for (let n = 0; n < 1000; n++) {
    const area = String(n).padStart(3, "0");
    if (table.of(area)) regions.push(area);
  }
  return regions;
};

/** The usual scripts: what a variant of a language can add to its code, besides a region. */
const USUAL_SCRIPTS = ["Latn", "Cyrl", "Arab", "Hans", "Hant", "Deva"];

let scripts: string[] | undefined;

/** Every script this computer has a name for. Listed once, and only when a typed name needs it. */
const allScripts = () => {
  if (scripts) return scripts;
  const table = parts("en", "script");
  scripts = [];
  for (const a of LETTERS) for (const b of LETTERS) for (const c of LETTERS) for (const d of LETTERS) if (table.of(a.toUpperCase() + b + c + d)) scripts.push(a.toUpperCase() + b + c + d);
  return scripts;
};

/** The scripts or regions that a typed name mentions, by their English name or by their name in the language itself. */
const mentioned = (codes: string[], type: "script" | "region", language: string, wanted: string) =>
  codes.filter((code) =>
    [parts("en", type), parts(language, type)].some((table) => {
      const name = key(table.of(code));
      return name.length > 1 && wanted.includes(name);
    }),
  );

/** Variants whose usual name doesn't carry the name of the language, such as Flemish for nl-BE. */
const NAMED_APART = ["nl-BE", "ro-MD", "fa-AF", "sw-CD", "nds-NL", "ar-001"];

/** Whether `wanted` is a name of the variant `tag`: in English or in the language itself, as "Brazilian Portuguese" or as "Portuguese (Brazil)". */
const variantCalled = (tag: string, wanted: string) => {
  const own = tag.split("-")[0]!;
  return [names("en"), names("en", true), names(own), names(own, true), names(tag), names(tag, true)].some((table) => key(table.of(tag)) === wanted);
};

let languages: string[] | undefined;

/** The code of every language this computer has a name for. Two-letter codes first: they are the ones people know. */
const allLanguages = () => {
  if (languages) return languages;
  const found = new Set<string>();
  for (const length of [2, 3]) {
    for (let n = 0; n < 26 ** length; n++) {
      let candidate = "";
      for (let i = 0, rest = n; i < length; i++, rest = Math.floor(rest / 26)) candidate = LETTERS[rest % 26] + candidate;
      const tag = languageTag(candidate);
      if (tag) found.add(tag);
    }
  }
  return (languages = [...found]);
};

/** The language that has the name a person typed: its English name or its own name, or a name of one of its variants. */
function languageCalled(typed: string): string | undefined {
  const wanted = key(typed);
  if (!wanted) return undefined;
  // The name of a variant carries the name of its language: those languages are looked at again below.
  const carried: string[] = [];
  for (const tag of allLanguages()) {
    const english = key(names("en").of(tag));
    const own = key(names(tag).of(tag));
    if (english === wanted || own === wanted) return tag;
    if ((english.length > 1 && wanted.includes(english)) || (own.length > 1 && wanted.includes(own))) carried.push(tag);
  }
  for (const tag of NAMED_APART) if (languageTag(tag) === tag && variantCalled(tag, wanted)) return tag;
  for (const language of carried) {
    for (const part of [...USUAL_SCRIPTS, ...allRegions()]) {
      const tag = languageTag(`${language}-${part}`);
      if (tag && variantCalled(tag, wanted)) return tag;
    }
  }
  // A name with a script in it, alone or before a region: "Punjabi (Gurmukhi)", "Chinese (Traditional, Taiwan)".
  for (const language of carried) {
    // The two ways to write Chinese have two names each: "Traditional" inside the name of a language, "Traditional
    // Han" alone. Which of them a lookup of the script gives is up to the runtime, so both are tried whatever it says.
    const withScript = [...new Set(["Hans", "Hant", ...mentioned(allScripts(), "script", language, wanted)])];
    const inRegions = mentioned(allRegions(), "region", language, wanted);
    for (const script of withScript) {
      for (const region of ["", ...inRegions.map((r) => `-${r}`)]) {
        const tag = languageTag(`${language}-${script}${region}`);
        if (tag && variantCalled(tag, wanted)) return tag;
      }
    }
  }
  return undefined;
}

/**
 * Every language that what a person typed in the terminal can mean: by its code, its English name or its own name.
 * Also a variant that has a script, a region or both in its code, such as "Brazilian Portuguese" for pt-BR, "简体中文"
 * for zh-Hans or "Serbian (Latin, Serbia)" for sr-Latn-RS: every name that languageName() prints is understood here.
 *
 * Nearly always that is one language, or none. A few short words are two: "Ga" is the name of a language (its code
 * is gaa) and, as a code, Irish. Written the way codes are, in lower case, such a word is taken as the code.
 * Written any other way it could be either, and both are returned for the person to choose from: nothing is saved
 * on a guess.
 */
export function languageReadings(typed: string): string[] {
  const plain = typed.trim();
  const code = languageTag(plain.replace(/_/g, "-"));
  if (code && (plain === plain.toLowerCase() || !/^[a-z]{2,3}$/i.test(plain))) return [code];
  const name = languageCalled(typed);
  return [...new Set([code, name].filter((tag): tag is string => Boolean(tag)))];
}

/** The one language that what a person typed means, or undefined when it means none or could mean two. */
export function languageCode(typed: string): string | undefined {
  const found = languageReadings(typed);
  return found.length === 1 ? found[0] : undefined;
}

/**
 * The line that opens every answer once the person chose a language in the terminal. Empty while the choice is
 * left to the assistant, which then writes in the language the person writes in.
 */
export function languageNote(language: unknown): string {
  const name = languageName(language);
  return name ? `Write to the user in ${name}, the language they chose in tg-digest's settings, unless they ask for another language.\n` : "";
}
