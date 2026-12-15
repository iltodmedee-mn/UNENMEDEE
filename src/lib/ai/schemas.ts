import { z } from "zod";

import { LEAKED_KEYS, stripBullet } from "@/lib/format";
import { isForeignItem, isLatinText } from "@/lib/script";
import { isAiTopic } from "@/lib/topics";
import { RISK_FLAG_THRESHOLD } from "@/lib/types";

import { cleanModelText } from "./fact-spin";
import { cleanImpact, cleanReaderTitle } from "./reader-view";

/**
 * Cuts a model text to `max` characters at a word boundary (with "…"). A long-but-valid reply is
 * shortened, never failed: a failure would park the article (Audit 6 P7).
 */
export function clip(value: string, max: number): string {
  if (value.length <= max) return value;
  const cut = value.slice(0, max - 1);
  const space = cut.search(/\s\S*$/);
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

const CYRILLIC_ONLY = "written in Latin letters, not Mongolian Cyrillic";

/** Longest single model text (a fact, a reason, a question) kept. */
const ITEM_MAX = 300;

/** LLMs sometimes return numbers as strings or out of range: coerce and clamp. */
const score = z.coerce
  .number()
  .catch(0)
  .transform((n) => Math.max(0, Math.min(100, Math.round(n))));

/** Optional score: null when the model left it out (older prompts, small models). */
const optionalScore = z.unknown().transform((v) => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : null;
});

/**
 * A model text field. `z.coerce.string()` turned a missing key into the text "undefined" (zod 4)
 * and an object into "[object Object]"; both reached the article page and the Tier-2 prompt.
 */
const text = z.unknown().optional().transform((v) => clip(cleanModelText(typeof v === "number" ? String(v) : v), ITEM_MAX));

const stringList = (max: number) =>
  z
    .array(z.unknown())
    .catch([])
    .transform((xs) => [...new Set(xs.map((x) => clip(cleanModelText(typeof x === "number" ? String(x) : x), ITEM_MAX)).filter(Boolean))].slice(0, max));

// A reply whose summary holds its own JSON keys (LEAKED_KEYS, format.ts) fails, so the repair retry runs.

export const Tier1Schema = z
  .object({
    // One line per sentence; a "- " / "• " list marker is dropped (the page draws its own bullets).
    tldr_summary: z
      .union([z.string(), z.array(z.string())])
      .transform((v) => (Array.isArray(v) ? v.join("\n") : v).split("\n").map(stripBullet).filter(Boolean).join("\n")),
    facts: stringList(12),
    spin_detected: text,
    // Null when the model gave no assessment: a default of 0 printed "Пи-ар 100%" on official news.
    neutrality_score: optionalScore.optional(),
    entities: z
      .object({
        people: stringList(20),
        orgs: stringList(20),
        amounts_mnt: stringList(15),
      })
      .catch({ people: [], orgs: [], amounts_mnt: [] }),
    risk_score: score,
    risk_reason: text,
    importance_score: optionalScore.optional(),
    /** Unknown or missing topics become null (the source domain decides). */
    topic: z
      .unknown()
      .transform((v) => (typeof v === "string" && isAiTopic(v.trim().toLowerCase()) ? v.trim().toLowerCase() : null))
      .optional(),
    /** Shape checks only here; analyze.ts checks every number against the article (reader-view.ts). */
    reader_title: z.unknown().transform((v) => cleanReaderTitle(v, "", null)).optional(),
    impact: z.unknown().transform((v) => cleanImpact(v, null)).optional(),
    risk_flag: z.unknown().optional(),
  })
  // risk_flag is derived deterministically, never trusted from the model.
  .transform((v) => ({
    ...v,
    neutrality_score: v.neutrality_score ?? null,
    importance_score: v.importance_score ?? null,
    topic: v.topic ?? null,
    reader_title: v.reader_title ?? null,
    impact: v.impact ?? null,
    risk_flag: v.risk_score >= RISK_FLAG_THRESHOLD,
  }))
  .refine((v) => v.tldr_summary.length >= 20, { error: "tldr_summary is empty" })
  .refine((v) => !LEAKED_KEYS.test(v.tldr_summary), { error: "tldr_summary holds the rest of the JSON reply" })
  // Cyrillic only (script.ts): a transliterated reply fails, so the repair retry or the next provider writes it.
  // Field by field, and line by line in the summary and the facts: one English sentence next to long
  // Cyrillic ones passed as one joined text (audit B-8). A Latin company name inside a Mongolian
  // fact stays (isForeignItem).
  .refine((v) => [v.spin_detected, v.risk_reason].every((f) => !isLatinText(f)) && [...v.tldr_summary.split("\n"), ...v.facts].every((f) => !isForeignItem(f)), {
    message: "the reply is written in Latin letters, not Mongolian Cyrillic",
  });

export type Tier1Result = z.output<typeof Tier1Schema>;

export const Tier2Schema = z.object({
  analysis_markdown: z.string().min(80).transform((v) => clip(v, 12_000)).refine((v) => !isLatinText(v), CYRILLIC_ONLY),
  citizen_questions: stringList(8).refine((qs) => qs.every((q) => !isForeignItem(q)), CYRILLIC_ONLY),
});

export type Tier2Result = z.output<typeof Tier2Schema>;

export const ClusterSchema = z.object({
  title: z.string().min(5).max(200).refine((v) => !isLatinText(v), CYRILLIC_ONLY),
  synthesis: z.string().min(40).transform((v) => clip(v, 1_500)).refine((v) => !isLatinText(v), CYRILLIC_ONLY),
});

export type ClusterResult = z.output<typeof ClusterSchema>;

/** A model's text field: strings and numbers as written, anything else (null, objects) empty. */
const plain = (v: unknown) => (typeof v === "string" ? cleanModelText(v) : typeof v === "number" && Number.isFinite(v) ? String(v) : "");

/**
 * One editor item. Checked one by one: with `z.coerce.string()` a null "why" was printed as
 * "null", and one item with an id like "12a" failed the whole edition (repair call, then the
 * rule-based fallback) although nine items were fine. A bad item is dropped instead.
 */
const DigestItemSchema = z.object({
  id: z.union([z.number(), z.string().regex(/^\s*\d+\s*$/)]).transform(Number).pipe(z.number().int().positive()),
  headline: z.unknown().transform((v) => plain(v).slice(0, 240)).pipe(z.string().min(5)).refine((v) => !isLatinText(v), CYRILLIC_ONLY),
  why: z.unknown().transform((v) => plain(v).slice(0, 600)),
});

export const DigestSchema = z.object({
  title: z.unknown().transform((v) => plain(v).slice(0, 200)).refine((s) => s.length >= 5, "title is empty").refine((v) => !isLatinText(v), CYRILLIC_ONLY),
  intro: z.unknown().transform((v) => clip(plain(v), 600)).refine((s) => s.length >= 30, "intro is empty").refine((v) => !isLatinText(v), CYRILLIC_ONLY),
  items: z
    .array(z.unknown())
    .transform((list) => list.flatMap((item) => {
      const r = DigestItemSchema.safeParse(item);
      return r.success ? [r.data] : [];
    }))
    .refine((list) => list.length >= 1, "no usable items"),
});

export type DigestResult = z.output<typeof DigestSchema>;

/** Extracts the first JSON object from a model reply (handles ```json fences and chatter). */
export function parseJsonLoose(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const trimmed = (fenced ? fenced[1] : text).trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
  try {
    return JSON.parse(trimmed);
  } catch {
    let depth = 0;
    let inString = false;
    let escaped = false;
    let objStart = -1;
    for (let i = 0; i < trimmed.length; i++) {
      const ch = trimmed[i];
      if (escaped) {
        escaped = false;
        continue;
      }
      if (inString) {
        if (ch === "\\") escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') inString = true;
      else if (ch === "{") {
        if (depth === 0) objStart = i;
        depth++;
      } else if (ch === "}" && depth > 0) {
        depth--;
        if (depth === 0 && objStart >= 0) {
          try {
            return JSON.parse(trimmed.slice(objStart, i + 1));
          } catch {
            objStart = -1;
          }
        }
      }
    }
    throw new Error("Model reply contained no JSON object");
  }
}
