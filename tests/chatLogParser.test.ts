import * as fs from 'fs';
import * as path from 'path';
import { describe, expect, it } from 'vitest';
import { buildAugmentIndex } from '@shared/augmentTextMatcher';
import { parseChatAugmentLines } from '@shared/chatLogParser';
import type { RawAugment } from '@shared/types';

const augmentsPath = path.resolve(
  __dirname,
  '../resources/data/snapshot/augments.json'
);
const augments = JSON.parse(fs.readFileSync(augmentsPath, 'utf8')) as Record<string, RawAugment>;
const index = buildAugmentIndex(augments);

describe('chatLogParser', () => {
  it('captures local player augment pick and excludes teammates', () => {
    const seen = new Set<string>();
    const res = parseChatAugmentLines(
      [
        '队友小明 获得了强化符文：珠光护手',
        '我的召唤师名 获得了强化符文：炼狱导管',
        '我的召唤师名 获得了强化符文：炼狱导管' // duplicate line across frames
      ],
      {
        localPlayerNames: ['我的召唤师名', '布兰德'],
        otherPlayerNames: ['队友小明'],
        augmentIndex: index,
        seenLineHashes: seen
      }
    );

    expect(res.events).toHaveLength(1);
    expect(res.events[0].augmentId).toBe('1045');
    expect(res.events[0].isTransmuteResult).toBe(false);
  });

  it('captures 质变：棱彩阶 and 质变：混沌 (2 augments) transformation outcomes', () => {
    const seen = new Set<string>();
    const res = parseChatAugmentLines(
      [
        '[系统] 我的召唤师名 质变为：魔法飞弹',
        '[系统] 我的召唤师名 质变：混沌 获得了：易损、超凡邪恶'
      ],
      {
        localPlayerNames: ['我的召唤师名'],
        otherPlayerNames: ['敌方英雄'],
        augmentIndex: index,
        seenLineHashes: seen
      }
    );

    expect(res.events.map((e) => e.augmentId)).toEqual(['1133', '1092', '1390']);
    expect(res.events.every((e) => e.isTransmuteResult)).toBe(true);
  });

  it('captures Riot CN phrasings (变成/转变为/【...】), wrapped lines, and pendingTransmuteId fallback', () => {
    const seen = new Set<string>();
    const res = parseChatAugmentLines(
      [
        '[系统] 我的召唤师名 随机获得了【珠光护手】',
        '[系统] 质变：棱彩阶 已变成',
        '【炼狱导管】',
        '队友小明 变成了：【易损】'
      ],
      {
        localPlayerNames: ['我的召唤师名'],
        otherPlayerNames: ['队友小明'],
        pendingTransmuteId: '1238',
        augmentIndex: index,
        seenLineHashes: seen
      }
    );

    expect(res.events.map((e) => e.augmentId)).toEqual(['1048', '1045']);
    expect(res.events.every((e) => e.isTransmuteResult)).toBe(true);

    // Garbled prefix without verb still recovers matching-rarity prismatic augment when pendingTransmuteId=1238
    const fallbackRes = parseChatAugmentLines(['玩家 获得噪点 【炼狱导管】', '【渴血】'], {
      localPlayerNames: ['我的召唤师名'],
      otherPlayerNames: [],
      pendingTransmuteId: '1238',
      augmentIndex: index,
      seenLineHashes: new Set()
    });
    // 渴血 is silver while pending 1238 expects prismatic, so only 炼狱导管 (prismatic) matches
    expect(fallbackRes.events.map((e) => e.augmentId)).toEqual(['1045']);

    // Real helper.log combat / quest / shop noise lines must NEVER produce false transmute hits
    const noiseRes = parseChatAugmentLines(
      [
        '12:19圣锤之毅（圣锤之毅）已完成其海牛阿福的勇士！',
        '出售撤销',
        '13:09 afojs (正义巨像): R-就绪(距离内：铁血狼母,异画师,法外狂徒)',
        '11:51铁血狼母（铁血狼母)击杀了圣锤之毅（圣锤之毅）完成了一次双杀！'
      ],
      {
        localPlayerNames: ['我的召唤师名'],
        otherPlayerNames: ['圣锤之毅', '铁血狼母'],
        pendingTransmuteId: '1238',
        augmentIndex: index,
        seenLineHashes: new Set()
      }
    );
    expect(noiseRes.events).toEqual([]);
  });

  it('distinguishes real CN 已选择了 lines from transmute outcomes and deduplicates OCR bracket jitter', () => {
    const seen = new Set<string>();
    const res1 = parseChatAugmentLines(
      [
        '04:04afojs（暗裔剑魔)已选择了钢化你心。',
        '04:04 afojs（暗裔剑魔）已选择了钢化你心。' // fullwidth/halfwidth bracket & space jitter
      ],
      {
        localPlayerNames: ['afojs', '暗裔剑魔'],
        otherPlayerNames: ['荣耀行刑官'],
        pendingTransmuteId: '1238',
        augmentIndex: index,
        seenLineHashes: seen
      }
    );
    expect(res1.events).toHaveLength(1);
    expect(res1.events[0].name).toBe('钢化你心');
    expect(res1.events[0].isTransmuteResult).toBe(false);

    // Same line for a teammate must be ignored cleanly
    const res2 = parseChatAugmentLines(['04:04afojs（暗裔剑魔)已选择了钢化你心。'], {
      localPlayerNames: ['荣耀行刑官'],
      otherPlayerNames: ['afojs', '暗裔剑魔'],
      pendingTransmuteId: '1238',
      augmentIndex: index,
      seenLineHashes: new Set()
    });
    expect(res2.events).toEqual([]);
  });
});
