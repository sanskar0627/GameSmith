const LEET: Record<string, string> = { "0": "o", "1": "i", "!": "i", "3": "e", "4": "a", "@": "a", "5": "s", "$": "s", "7": "t", "8": "b", "9": "g", "|": "i", "+": "t" };

const ANYWHERE = [
  "fuck", "fuk", "fck", "shit", "cunt", "bitch", "nigg", "nigga", "fag", "faggot", "whore", "slut", "dick", "cock", "pussy",
  "penis", "vagina", "porn", "rape", "rapist", "nazi", "hitler", "kkk", "retard", "wank", "twat", "bastard", "boob", "tits",
  "dildo", "cum", "jizz", "anal", "kike", "spic", "chink", "tranny", "molest", "pedo", "incest", "suicide", "kys", "sex",
];

const WHOLE_WORDS = ["ass", "arse", "hoe", "homo", "gay", "nig", "jap", "paki", "coon", "damn", "hell", "piss", "crap", "butt", "nude", "naked", "kill"];

const SAFE_SUBSTRINGS = ["class", "pass", "grass", "bass", "mass", "assassin", "scunthorpe", "cocktail", "peacock", "hancock", "dickens", "shitake", "cumulus", "document", "sussex", "essex", "analys", "canal", "banal", "spice", "hello", "shell", "shello", "therapist", "grape", "drape", "skill", "kiln", "skilled", "butter", "button", "sextant", "sexton"];

export const NAME_PATTERN = /^[\p{L}\p{N}][\p{L}\p{N} _.-]{0,18}[\p{L}\p{N}]$/u;

function normalize(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[0-9!@$|+]/g, (c) => LEET[c] ?? c);
}

function collapseRepeats(text: string): string {
  return text.replace(/(.)\1+/g, "$1");
}

export function isProfane(text: string): boolean {
  const normal = normalize(text);
  let compact = normal.replace(/[^a-z]/g, "");
  for (const safe of SAFE_SUBSTRINGS) compact = compact.split(safe).join("_");
  const collapsed = collapseRepeats(compact);
  if (ANYWHERE.some((w) => compact.includes(w) || collapsed.includes(collapseRepeats(w)))) return true;
  const words = normal.split(/[^a-z]+/).filter(Boolean);
  return words.some((w) => WHOLE_WORDS.includes(w) || WHOLE_WORDS.includes(collapseRepeats(w)) || WHOLE_WORDS.includes(`${w.replace(/s$/, "")}`));
}

export type NameCheck = { ok: true; name: string } | { ok: false; error: string };

export function checkDisplayName(raw: unknown): NameCheck {
  if (typeof raw !== "string") return { ok: false, error: "Pick a name." };
  const name = raw.normalize("NFC").replace(/\s+/g, " ").trim();
  if (name.length < 2 || name.length > 20) return { ok: false, error: "Names are 2 to 20 characters." };
  if (!NAME_PATTERN.test(name)) return { ok: false, error: "Use letters, numbers, spaces, dots, dashes or underscores." };
  if (/[@]|https?|www\.|\.(com|net|org|io|gg)\b/i.test(name)) return { ok: false, error: "Names can't contain links or emails." };
  if (/\d{5,}/.test(name)) return { ok: false, error: "Names can't contain long numbers." };
  if (isProfane(name)) return { ok: false, error: "That name isn't allowed. Try another." };
  return { ok: true, name };
}

export function defaultPlayerName(playerId: string): string {
  return `Player ${playerId.replace(/-/g, "").slice(0, 4).toUpperCase()}`;
}
