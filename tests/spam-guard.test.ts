import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { looksLikeHackedSpam } from "@/lib/scraper/spam";

describe("looksLikeHackedSpam", () => {
  it("catches real hacked ncge.gov.mn gambling and piracy spam", () => {
    const spamSamples = [
      { title: "Лучшие онлайн казино 2026: Riobet Казахстан топ-10 провайдеров", text: "Онлайн казино на реальные деньги", url: "https://www.ncge.gov.mn/5951" },
      { title: "Рейтинг легальних казино України Riobet на 2026 рік: ТОП", text: "Огляд казино", url: "https://www.ncge.gov.mn/5953" },
      { title: "Casino Online Schweiz: Was Spieler wissen sollten", text: "Online casino bonus", url: "https://www.ncge.gov.mn/5956" },
      { title: "Лучшие онлайн казино на реальные деньги Риобет зеркало на сегодня 2026", text: "Риобет зеркало", url: "https://www.ncge.gov.mn/5949" },
      { title: "Лицензионные lucky jet онлайн казино в 2026 рейтинг лучших", text: "Lucky jet", url: "https://www.ncge.gov.mn/5922" },
      { title: "Is 123Movies Safe? Top 5 Alternatives to 123Movies for Streaming Movies", text: "Streaming movies free", url: "https://www.ncge.gov.mn/5926" },
      { title: "Browser oder App? Goldbet Casino für Österreich getestet", text: "Goldbet casino", url: "https://www.ncge.gov.mn/5912" },
      { title: "Mejores casinos online que acepta Neteller España 2026", text: "Casinos online", url: "https://www.ncge.gov.mn/5916" },
      { title: "Güvenilir Spor Bahisleri ve Casino Sitesi", text: "Canlı bahis ve casino", url: "https://www.ncge.gov.mn/5819" },
      { title: "Odkryj Magię Gier w Casino Vox PL: Twoje Nowe Miejsce na Rozrywkę", text: "Casino Vox PL", url: "https://www.ncge.gov.mn/5875" },
      { title: "Top official StarkBet site 10 Online Casinos for Real Money", text: "Slots and blackjack", url: "https://www.ncge.gov.mn/5645" },
      { title: "Bovada Casino Review 2026: Player & Expert Insights", text: "Poker and betting", url: "https://www.ncge.gov.mn/5669" },
      { title: "Best Online Casinos for Real Money 2026", text: "Free spins and jackpot", url: "https://www.ncge.gov.mn/5687" },
      { title: "Home of MoonWin Casino: Quick Payouts, Live Games, and More", text: "MoonWin Casino", url: "https://www.ncge.gov.mn/5470" },
      { title: "Casinos Offering No Deposit Bonuses: Top No Deposit Bonus", text: "No deposit bonus", url: "https://www.ncge.gov.mn/5466" },
      { title: "Top 10 Online Casinos Accepting Paysafecard in 2026", text: "Online casinos", url: "https://www.ncge.gov.mn/5460" },
    ];
    for (const s of spamSamples) {
      assert.equal(looksLikeHackedSpam(s), true, `should block spam: ${s.title}`);
    }
  });

  it("never blocks genuine Mongolian Cyrillic government news", () => {
    const legitSamples = [
      { title: "Цахим мөрийтэй тоглоомын эсрэг хууль баталлаа", text: "Улсын Их Хурал цахим мөрийтэй тоглоом, онлайн казиногийн үйл ажиллагааг хязгаарлах хуулийг баталлаа." },
      { title: "Казиногийн тухай хуулийн төслийг УИХ-аар хэлэлцлээ", text: "Засгийн газраас өргөн мэдүүлсэн казиногийн тухай хуулийн төслийг хэлэлцэж байна." },
      { title: "Төрийн цахим хуудасны аюулгүй байдлыг сайжруулах шийдвэр гарлаа", text: "Төрийн байгууллагуудын вэбсайтад кибер халдлагын эсрэг хамгаалалт нэвтрүүлэхээр боллоо." },
      { title: "Эрүүл мэндийн төвийн 57 эмч цас, мөс цэвэрлэлээ", text: "Налайх дүүргийн эмнэлгийн ажилтнууд орчноо цэвэрлэж, иргэдэд үйлчилж байна." },
      { title: "Foreign news brief: EU meeting on trade", text: "European Commission officials met to discuss bilateral trade agreements and customs standards." },
    ];
    for (const s of legitSamples) {
      assert.equal(looksLikeHackedSpam(s), false, `should allow legit: ${s.title}`);
    }
  });
});
