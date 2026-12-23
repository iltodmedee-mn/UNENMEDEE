/**
 * Detects SEO-spam / gambling / piracy / pharma pages injected onto compromised `.gov.mn` sites
 * (Dec 2026: `ncge.gov.mn` published 20+ foreign online-casino and 123Movies posts under `/5466`–`/5956`,
 * which the AI rated importance 80–90 as "casino ads on a government site").
 *
 * Rules are intentionally strict against false positives: genuine Mongolian Cyrillic government
 * news (e.g. legislation about gambling, casinos, or cybersecurity) is never blocked.
 */
export const SPAM_HASH = "spam";

const MONGOLIAN_LETTERS = /[өүӨҮ]/;
const MONGOLIAN_WORDS =
  /(?:^|[^\p{L}])(монгол|улсын|засгийн|газрын|яамны|аймгийн|сумын|дүүргийн|төгрөг|хууль|тогтоол|мэдээ|шийдвэр|төсөв|тендер|иргэд|байна|боллоо|гаргалаа)(?:$|[^\p{L}])/iu;

const EXPLICIT_SPAM_PHRASE =
  /\b(123movies|riobet|1xbet|mostbet|moonwin|bovada|goldbet|starkbet|lucky\s*jet|casino\s*vox|pin-?up\s*casino|vulkan\s*vegas|no\s+deposit\s+bonus(?:es)?|online\s+casinos?|casino\s+online|best\s+online\s+casino|real\s+money\s+casino|spor\s+bahisleri|bahis\s+sitesi|paysafecard\s+casino|viagra|cialis)\b/i;

const RU_UK_SPAM_PHRASE =
  /(онлайн[\s-]+казино|легальних\s+казино|казино\s+на\s+реальные\s+деньги|риобет\s+зеркало|бездепозитн\w+\s+бонус|игровые\s+автоматы\s+на\s+деньги)/iu;

const SPAM_TOKENS = /\b(casino|casinos|slots|roulette|blackjack|betting|jackpot|free\s+spins|bahis|123movies|streaming\s+movies)\b|казино|зеркало/giu;

function hasMongolian(text: string): boolean {
  return MONGOLIAN_LETTERS.test(text) || MONGOLIAN_WORDS.test(text);
}

/** True when an item looks like injected foreign gambling/piracy/pharma SEO spam on a hacked site. */
export function looksLikeHackedSpam(item: { title: string; text: string; url?: string }): boolean {
  const title = item.title ?? "";
  const text = item.text ?? "";
  const url = item.url ?? "";

  if (hasMongolian(title)) return false;

  const titleOrUrl = `${title}\n${url}`;
  if (EXPLICIT_SPAM_PHRASE.test(titleOrUrl) || RU_UK_SPAM_PHRASE.test(titleOrUrl)) {
    return true;
  }

  const combined = `${title}\n${text}`;
  if (hasMongolian(combined)) return false;

  const matches = combined.match(SPAM_TOKENS);
  return (matches?.length ?? 0) >= 2;
}
