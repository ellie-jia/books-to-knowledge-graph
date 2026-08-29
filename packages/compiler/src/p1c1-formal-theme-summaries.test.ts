import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { bookMapSchema } from "@bkg/schema";
import { parse as parseYaml } from "yaml";
import { describe, expect, it } from "vitest";
import { hashCanonical } from "./fingerprint.js";

const FORMAL_BOOKS = [
  "advantage",
  "harvard",
  "soil-ecosystems",
  "urban-balcony-gardening",
] as const;

const FORMAL_BOOK_MAP_BASELINE_HASHES = {
  advantage: "sha256:2afa08ee48828fd9520bf5b63b904c7bb6ba52d5135b23054e7db9af717ae677",
  harvard: "sha256:da5953487ca5a3233db5c11c3fc7fd2b61cfea8ede68a51fdfe29203f392c28a",
  "soil-ecosystems": "sha256:56c626ba87850ef7b9e11beab927f9ce6a0685e8202819204c28b6955e22674a",
  "urban-balcony-gardening": "sha256:8a3e7cb01b0222cf33752a03d2fcdf4956226b67b9a965d10aa73869ff01c01b",
} as const;

const EXPECTED_SUMMARIES = {
  "advantage/negotiation-foundations": "本主题把目标设定、底线、信息需求与替代方案组织成谈判前的准备框架。它帮助谈判者先明确要争取什么、能让到哪里以及还需验证什么，再据此选择策略，避免只靠临场反应。",
  "advantage/opening-and-bargaining": "本主题覆盖高开局、首次报价反应、议价措辞和让步交换等开局动作。核心逻辑是主动设计报价与让步节奏，同时让每次退让都换回对等价值，避免过早暴露底线或形成单向让步。",
  "advantage/impasse-and-concessions": "本主题区分僵局、困境与死胡同等不同停滞状态，并汇集搁置议题、重建动力、条件交换和第三方介入等处理方法。使用时应先判断停滞类型，再选择恢复推进的手段，而不是把所有卡住都当成同一种问题。",
  "advantage/tactical-maneuvers": "本主题汇集诱饵、红鲱鱼、蚕食等常见进攻战术，以及主笔权、书面确认和全文复核等合同防护方法。它强调既要识别对方如何转移注意或追加条件，也要把口头共识准确固定为可执行协议。",
  "advantage/conflict-resolution": "本主题说明谈判无法自行解决时，如何在调解、仲裁和更正式的冲突处理程序之间选择。关键不是尽快引入第三方，而是根据冲突性质、决定权归属和中立要求选择程序，并降低关系与局势继续升级的风险。",
  "advantage/pressure-and-information": "本主题把期限、退出能力、情报搜集、措辞变化和非语言信号视为判断谈判态势的输入。它帮助谈判者区分真实约束与人为压力，在证据不足时继续验证，而不是被时间或表面信号迫使仓促让步。",
  "advantage/culture-and-communication": "本主题讨论不同文化中的关系取向、沟通习惯、措辞和非语言变化如何影响谈判理解。文化倾向只能作为待验证的假设，必须结合当事人的实际行为核对，避免把群体概括变成对个人的刻板判断。",
  "advantage/negotiator-mindset": "本主题把性格特质、自我信念、不确定性耐受和压力管理放在同一谈判者能力框架中。它关注这些内在因素如何影响判断、坚持与影响力，并提醒谈判者先管理自己的反应，再试图改变对方。",
  "advantage/sources-of-power": "本主题梳理信息、合法性、情境、标准、奖惩、退出能力等多种谈判力量来源。力量不是固定地属于某一方，而要根据当前局势识别、组合和补偿；依赖单一筹码会使策略在条件变化时迅速失效。",
  "advantage/win-win-outcomes": "本主题把双赢理解为扩大可交换价值、保护双方可接受性并形成可持续协议，而不是简单平均让步。它要求在结束时同时检查结果、关系与执行条件，并通过复盘确认哪些做法真正创造了增量价值。",
  "harvard/negotiation-diagnosis": "本主题用架构、流程与同理心三种力量诊断谈判为何受阻。先确认障碍来自选择如何被定义、互动如何运行，还是各方未能理解彼此，再选择干预，可以避免在错误层面反复争论方案。",
  "harvard/framing-power": "本主题关注议题定义、选择集合、共同身份、幕后听众和参与规则如何塑造各方眼中的可接受结果。改变架构不是美化措辞，而是重新组织决策环境，使原本不可谈的选择获得新的比较与说明方式。",
  "harvard/process-power": "本主题说明在实质条件之外，谁参与、先谈什么、如何交换信息以及怎样确认下一步，同样决定谈判能否推进。先修复失效的互动流程再进入实质讨论，可以降低重复对抗，但流程设计不能替代对核心利益的处理。",
  "harvard/empathy-power": "本主题把同理心理解为准确认识对方为何如此行动，而不是同情、认同或放弃自身立场。通过验证认知差异、分开人与问题并修复关系，各方才能设计更可接受的方案；未经核对的心理猜测不能冒充理解。",
  "harvard/future-practice": "本主题把架构、流程和同理心整合为一个持续诊断与行动循环。实践中先提出对障碍的假设，再用互动结果和反馈检验并调整下一步，而不是把三种力量当成一次性使用的固定技巧。",
  "soil-ecosystems/core-practices": "本主题把土壤孔隙、水气状态、有机质分解、根系活动与微生物协作视为相互影响的生态过程。实践重点是先观察这些反馈，再以低扰动方式调整水分与养分管理，使资源循环和土壤恢复能力逐步改善。",
  "urban-balcony-gardening/core-practices": "本主题把光照、根域、容器重量、排水、轮作混植与收获记录组织成阳台种植的反馈循环。种植者根据实际生长和资源压力持续调整位置、浇水与组合，而不是把一次性的品种或操作建议当成固定答案。",
} as const;

function bookMapRoot(): string {
  return resolve(
    process.env.P1C1_CURATION_ROOT ?? "archive/legacy-authority/2026-08-30/curation",
    "books",
  );
}

async function loadBookMap(bookKey: (typeof FORMAL_BOOKS)[number]) {
  const raw = await readFile(resolve(bookMapRoot(), bookKey, "book-map.yaml"), "utf8");
  return bookMapSchema.parse(parseYaml(raw));
}

describe("P1-C1 formal theme summaries", () => {
  it("matches the exact 17-entry golden and only changes the summary field", async () => {
    const expectedKeys = Object.keys(EXPECTED_SUMMARIES).sort();
    const actualEntries: string[] = [];

    for (const bookKey of FORMAL_BOOKS) {
      const bookMap = await loadBookMap(bookKey);
      expect(bookMap.themes).toHaveLength(bookKey === "advantage" ? 10 : bookKey === "harvard" ? 5 : 1);
      const { themes, ...mapWithoutThemes } = bookMap;
      expect(hashCanonical({
        ...mapWithoutThemes,
        themes: themes.map(({ summary: _summary, ...theme }) => theme),
      })).toBe(
        FORMAL_BOOK_MAP_BASELINE_HASHES[bookKey],
      );
      for (const theme of bookMap.themes) {
        const key = `${bookKey}/${theme.key}`;
        actualEntries.push(key);
        expect(theme.summary).toBe(EXPECTED_SUMMARIES[key as keyof typeof EXPECTED_SUMMARIES]);
      }
    }

    expect(actualEntries.sort()).toEqual(expectedKeys);
    expect(actualEntries).toHaveLength(17);
  });
});
