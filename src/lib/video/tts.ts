/**
 * Video narration with Gemini's speech model (the only speech model the project calls; the text
 * router still refuses them, `isTextModel`). The whole narration goes in one call with a short
 * director's note, which sounds like a person talking; sentence by sentence and sped up sounded
 * robotic (Oct 2026 samples). Voice "Charon" is the owner's pick (Dec 2026; "Aoede" before). Every call passes the budget
 * guard first and is logged with its cost to ai_usage_logs (CLAUDE.md rule #4).
 */
import type { BudgetGuard } from "@/lib/ai/limits";
import { estimateCostUsd } from "@/lib/ai/pricing";
import type { UsageLogger } from "@/lib/ai/router";
import { readJsonBody } from "@/lib/read-json";

export const TTS_MODEL = process.env.GEMINI_TTS_MODEL?.trim() || "gemini-3.8-flash-tts";
export const TTS_VOICE = process.env.GEMINI_TTS_VOICE?.trim() || "Charon";

/** The director's note: who speaks, where, how. Only the TRANSCRIPT is read aloud. */
// A man since Dec 1 2026: ElevenLabs' payment failed, Gemini's "Aoede" (a young woman) voiced the
// reels and the owner found her silly; of five male samples the owner picked "Charon", then the
// "radio host" style of three, and a pronunciation line after names and words came out wrong.
export function narrationPrompt(text: string): string {
  return `# AUDIO PROFILE: A man around thirty from Ulaanbaatar, Mongolian is his only language; he makes short news videos for young people on Facebook.
## THE SCENE: He is recording a 30-second news reel on his phone, talking straight to his followers like to a friend. Not a TV broadcast.
### DIRECTOR'S NOTES
Style: confident and clear, like a good radio host talking to one listener: steady pitch, firm stress on the important words, natural breathing, never an announcer reading, never theatrical.
Pacing: normal conversational speed, slightly slower on numbers and names so they are easy to catch.
Accent: native Khalkha Mongolian from Ulaanbaatar, careful with the endings of words.
Pronunciation: read every word exactly as it is spelled in Mongolian Cyrillic, as a native speaker would; never add, drop or change a sound, never read Cyrillic as Russian; names are said exactly as written.
#### TRANSCRIPT
${text}`;
}

/** A WAV container around raw 16-bit mono PCM (the API may answer either). */
export function pcmToWav(pcm: Buffer, sampleRate = 24_000): Buffer {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

export class SpeechError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SpeechError";
  }
}

/** Speaks `text` and returns a WAV file. Throws when the guard says no or the answer has no audio. */
export async function speak(opts: {
  text: string;
  apiKey: string;
  guard: BudgetGuard;
  log: UsageLogger;
  model?: string;
  voice?: string;
  fetchImpl?: typeof fetch;
}): Promise<Buffer> {
  const model = opts.model ?? TTS_MODEL;
  const allowed = await opts.guard.check("gemini");
  if (!allowed.ok) throw new SpeechError(`narration skipped: ${allowed.reason}`);
  const res = await (opts.fetchImpl ?? fetch)(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(opts.apiKey ? { "x-goog-api-key": opts.apiKey } : {}) },
    body: JSON.stringify({
      contents: [{ parts: [{ text: narrationPrompt(opts.text) }] }],
      generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: opts.voice ?? TTS_VOICE } } } },
    }),
    signal: AbortSignal.timeout(180_000),
  });
  const body = (await readJsonBody(res)) as {
    error?: { message?: string };
    candidates?: { content?: { parts?: { inlineData?: { mimeType?: string; data?: string } }[] } }[];
    usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
  };
  const promptTokens = body.usageMetadata?.promptTokenCount ?? 0;
  const audioTokens = body.usageMetadata?.candidatesTokenCount ?? 0;
  const cost = estimateCostUsd("gemini", promptTokens, audioTokens, model);
  const audio = body.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)?.inlineData;
  if (promptTokens || audioTokens) {
    await opts.log({ provider: "gemini", model, purpose: "video", promptTokens, completionTokens: audioTokens, estimatedCostUsd: cost, success: res.ok && !!audio });
    opts.guard.record("gemini", cost);
  }
  if (!res.ok) throw new SpeechError(`Gemini speech ${res.status}: ${(body.error?.message ?? res.statusText).slice(0, 200)}`);
  if (!audio?.data) throw new SpeechError("Gemini speech answered without audio");
  const raw = Buffer.from(audio.data, "base64");
  if (raw.subarray(0, 4).toString("latin1") === "RIFF") return raw;
  const rate = Number(/rate=(\d+)/.exec(audio.mimeType ?? "")?.[1] ?? 24_000);
  return pcmToWav(raw, rate);
}

/** Letters a second of the dry-run stand-in voice: a normal speaking pace (plausibleTake: 9–28). */
export const REHEARSAL_LETTERS_PER_S = 15;

/**
 * A stand-in voice for `video:make --dry-run`: a quiet 220 Hz tone as long as each sentence would
 * take to say, with the sentence starts known. A dry run used to call ElevenLabs or Gemini TTS,
 * spending money or credits it never logged (audit R-1); the layout and render are still tested.
 */
export function rehearsalVoice(says: string[], sampleRate = 24_000): { wav: Buffer; starts: number[] } {
  const starts: number[] = [];
  let t = 0;
  const lengths = says.map((s) => Math.max(0.6, s.replace(/[^\p{L}\p{N}]/gu, "").length / REHEARSAL_LETTERS_PER_S));
  for (const len of lengths) {
    starts.push(Number(t.toFixed(3)));
    t += len;
  }
  const samples = Math.ceil(t * sampleRate);
  const pcm = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i++) pcm.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 220 * i) / sampleRate) * 1_600), i * 2);
  return { wav: pcmToWav(pcm, sampleRate), starts };
}
