const COMMON_MOJIBAKE_REPLACEMENTS: Array<[RegExp, string]> = [
  [/Fran鑾給is/g, "Francois"],
  [/Moruj鑼玱/g, "Morujao"],
  [/Kr鏋歬er/g, "Kroeker"],
  [/Mac閿歞o/g, "Macedo"],
  [/Sch鐪塼ze/g, "Schuetze"],
  [/T鏋歭le/g, "Toelle"],
  [/T閺嬫le/g, "Toelle"],
  [/Schr枚dinger/g, "Schrodinger"],
];

const COMMON_MOJIBAKE_HYPHEN_REPLACEMENTS: Array<[RegExp, string]> = [
  [/\u9225\u6056/g, "-l"],
  [/\u9225\u6057/g, "-m"],
  [/\u9225\u6049/g, "-d"],
  [/\u9225\u604A/g, "-e"],
  [/\u9225\u605E/g, "-q"],
  [/\u9225\u6060/g, "-s"],
  [/\u9225\u6009/g, "-A"],
  [/\u9225\u600B/g, "-B"],
  [/\u9225\u600C/g, "-C"],
  [/\u9225\u6010/g, "-D"],
  [/\u9225\u6011/g, "-E"],
  [/\u9225\u6013/g, "-F"],
  [/\u9225\u605C/g, "-p"],
  [/\u9225\u6017/g, "-G"],
  [/\u9225\u6018/g, "-H"],
  [/\u9225\u6031/g, "-S"],
  [/\u9225\u6051/g, "-i"],
  [/\u9225\u6054/g, "-k"],
  [/\u9225\u6058/g, "-n"],
  [/\u9225\u6046/g, "-a"],
  [/\u9225\u6061/g, "-t"],
  [/\u9225\u6066/g, "-v"],
  [/\u9225\u6065/g, "-u"],
  [/\u9225\u6023/g, "-M"],
  [/\u9225\u6047/g, "-b"],
  [/\u9225\u602E/g, "-Q"],
  [/\u9225\u6048/g, "-c"],
  [/\u9225\u605F/g, "-r"],
  [/\u9225\u605B/g, "-o"],
  [/\u9225\u604C/g, "-f"],
  [/\u9225\u6071/g, "-x"],
  [/\u9225\u6072/g, "-y"],
  [/\u9225\u6074/g, "-z"],
  [/\u9225/g, "-"],
];

function escapeRegExpLiteral(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function transliterateUnicodeForEncodingRepair(char: string): string {
  const special: Record<string, string> = {
    "ß": "ss",
    "Æ": "AE",
    "æ": "ae",
    "Œ": "OE",
    "œ": "oe",
    "Ø": "O",
    "ø": "o",
    "Ð": "D",
    "ð": "d",
    "Þ": "Th",
    "þ": "th",
    "Ł": "L",
    "ł": "l",
    "µ": "mu",
    "Α": "Alpha",
    "Β": "Beta",
    "Γ": "Gamma",
    "Δ": "Delta",
    "Ε": "Epsilon",
    "Ζ": "Zeta",
    "Η": "Eta",
    "Θ": "Theta",
    "Ι": "Iota",
    "Κ": "Kappa",
    "Λ": "Lambda",
    "Μ": "Mu",
    "Ν": "Nu",
    "Ξ": "Xi",
    "Ο": "Omicron",
    "Π": "Pi",
    "Ρ": "Rho",
    "Σ": "Sigma",
    "Τ": "Tau",
    "Υ": "Upsilon",
    "Φ": "Phi",
    "Χ": "Chi",
    "Ψ": "Psi",
    "Ω": "Omega",
    "α": "alpha",
    "β": "beta",
    "γ": "gamma",
    "δ": "delta",
    "ε": "epsilon",
    "ζ": "zeta",
    "η": "eta",
    "θ": "theta",
    "ι": "iota",
    "κ": "kappa",
    "λ": "lambda",
    "μ": "mu",
    "ν": "nu",
    "ξ": "xi",
    "ο": "omicron",
    "π": "pi",
    "ρ": "rho",
    "σ": "sigma",
    "ς": "sigma",
    "τ": "tau",
    "υ": "upsilon",
    "φ": "phi",
    "χ": "chi",
    "ψ": "psi",
    "ω": "omega",
    "–": "-",
    "—": "-",
    "−": "-",
    "‐": "-",
    "‑": "-",
    "‒": "-",
    "‘": "'",
    "’": "'",
    "“": '"',
    "”": '"',
    "…": "...",
    " ": " ",
    " ": " ",
  };
  if (special[char] !== undefined) {
    return special[char];
  }
  const folded = char.normalize("NFKD").replace(/\p{Diacritic}/gu, "");
  return /^[\x20-\x7e]+$/.test(folded) ? folded : char;
}

function buildUtf8ReadAsGb18030RepairEntries(): Array<[RegExp, string]> {
  const decoder = new TextDecoder("gb18030");
  const codePoints: number[] = [];
  for (let code = 0x00a0; code <= 0x024f; code += 1) {
    codePoints.push(code);
  }
  for (let code = 0x0370; code <= 0x03ff; code += 1) {
    codePoints.push(code);
  }
  [
    0x2010, 0x2011, 0x2012, 0x2013, 0x2014, 0x2015, 0x2018, 0x2019, 0x201c, 0x201d,
    0x2026, 0x202f, 0x2212,
  ].forEach((code) => codePoints.push(code));

  const entries = new Map<string, string>();
  for (const code of codePoints) {
    const original = String.fromCodePoint(code);
    const replacement = transliterateUnicodeForEncodingRepair(original);
    if (!replacement || replacement === original) {
      continue;
    }
    const mojibake = decoder.decode(Buffer.from(original, "utf8"));
    if (
      mojibake &&
      mojibake !== original &&
      /[\u3400-\u9fff\uF900-\uFAFF]|鈥|鈭|閳|锟|�/.test(mojibake)
    ) {
      entries.set(mojibake, replacement);
    }
  }
  return Array.from(entries.entries())
    .sort((a, b) => b[0].length - a[0].length)
    .map(([mojibake, replacement]) => [new RegExp(escapeRegExpLiteral(mojibake), "g"), replacement]);
}

const UTF8_READ_AS_GB18030_REPAIR_ENTRIES: Array<[RegExp, string]> = (() => {
  try {
    return buildUtf8ReadAsGb18030RepairEntries();
  } catch {
    // Some Node/ICU builds do not ship the gb18030 encoding; skip mojibake repair rather than
    // crashing module load (which would take down every importer, including the orchestrator).
    return [];
  }
})();

function repairUtf8ReadAsGb18030Mojibake(value: string): string {
  return UTF8_READ_AS_GB18030_REPAIR_ENTRIES.reduce(
    (currentValue, [pattern, replacement]) => currentValue.replace(pattern, replacement),
    value || "",
  );
}

export function repairCommonMojibakeCharacters(value: string): string {
  const repairedHyphenPairs = COMMON_MOJIBAKE_HYPHEN_REPLACEMENTS.reduce(
    (currentValue, [pattern, replacement]) => currentValue.replace(pattern, replacement),
    repairUtf8ReadAsGb18030Mojibake(value ?? ""),
  );
  const repairedNames = COMMON_MOJIBAKE_REPLACEMENTS.reduce(
    (currentValue, [pattern, replacement]) => currentValue.replace(pattern, replacement),
    repairedHyphenPairs,
  )
    .replace(/Schr\u679Adinger/g, "Schrodinger")
    .replace(/Schr枚dinger/g, "Schrodinger")
    .replace(/鈥[\u6000-\u607F]?/g, "-")
    .replace(/鈥\?/g, "-");
  return COMMON_MOJIBAKE_HYPHEN_REPLACEMENTS.reduce(
    (currentValue, [pattern, replacement]) => currentValue.replace(pattern, replacement),
    repairedNames,
  )
    .replace(/ans盲tze/gi, "ansatze")
    .replace(/盲/g, "a");
}

export function normalizeScientificPlainText(value: string): string {
  return (value ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/\p{Cc}/gu, (character) => (character === "\n" || character === "\t" ? character : ""))
    .trim();
}
