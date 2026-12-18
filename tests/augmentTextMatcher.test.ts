import * as fs from 'fs';
import * as path from 'path';
import { describe, expect, it } from 'vitest';
import { buildAugmentIndex, matchAugmentName } from '@shared/augmentTextMatcher';
import type { RawAugment } from '@shared/types';

const augmentsPath = path.resolve(
  __dirname,
  '../resources/data/snapshot/augments.json'
);
const augments = JSON.parse(fs.readFileSync(augmentsPath, 'utf8')) as Record<string, RawAugment>;
const index = buildAugmentIndex(augments);

describe('augmentTextMatcher', () => {
  it('matches all 238 real CN augments exactly by their name', () => {
    expect(index.length).toBeGreaterThanOrEqual(230);
    for (const [id, aug] of Object.entries(augments)) {
      const res = matchAugmentName(aug.name, index);
      expect(res, `Failed exact match for ${id}:${aug.name}`).not.toBeNull();
      expect(res!.augmentId).toBe(id);
      expect(res!.matchType).toBe('exact');
    }
  });

  it('handles OCR punctuation noise, spacing, and slight character typos', () => {
    const res1 = matchAugmentName('质 变 : 棱 彩 阶', index);
    expect(res1?.augmentId).toBe('1238');

    const res2 = matchAugmentName('潘多拉的盒子', index); // real dict uses 潘朵拉的盒子
    expect(res2?.augmentId).toBe('12317');

    const res3 = matchAugmentName('炼狱导官', index); // 1-char OCR typo for 炼狱导管
    expect(res3?.augmentId).toBe('1045');

    const res4 = matchAugmentName('点亮他们!', index); // ASCII ! vs Chinese ！
    expect(res4?.augmentId).toBe('1051');
  });

  it('handles repeated-char glyph confusions such as 嗡嗡怪兽 / 稳稳怪兽 without confusing 热舞怪兽', () => {
    for (const variant of [
      '稳稳怪兽',
      '翁翁怪兽',
      '呜呜怪兽',
      '鸣鸣怪兽',
      '喝喝怪兽',
      '嗡翁怪兽',
      '嗡怪兽'
    ]) {
      const res = matchAugmentName(variant, index);
      expect(res, `Expected ${variant} to match 3058:嗡嗡怪兽`).not.toBeNull();
      expect(res!.augmentId).toBe('3058');
      expect(res!.name).toBe('嗡嗡怪兽');
    }

    const dance = matchAugmentName('热舞怪兽', index);
    expect(dance?.augmentId).toBe('3053');
    expect(dance?.matchType).toBe('exact');
  });

  it('handles other repeated-char augments, dropped punctuation, and 3-char 1-typo cleanly', () => {
    expect(matchAugmentName('息息小子', index)?.augmentId).toBe('1098');
    expect(matchAugmentName('一起抛抛', index)?.augmentId).toBe('3149');
    expect(matchAugmentName('小蜜蜂', index)?.augmentId).toBe('3086');
    expect(matchAugmentName('升级无尽之刃', index)?.augmentId).toBe('1336');
    expect(matchAugmentName('没法力没问题', index)?.augmentId).toBe('3059');
    expect(matchAugmentName('牙仙X', index)?.name).toBe('牙仙子');
    expect(matchAugmentName('X仙子', index)?.name).toBe('牙仙子');
  });

  it('preserves exact punctuation pairs and rejects 2-char typos or random HUD noise', () => {
    expect(matchAugmentName('罪恶快感!', index)?.augmentId).toBe('3004');
    expect(matchAugmentName('罪恶快感', index)?.name).toBe('罪恶快感');
    expect(matchAugmentName('罪恶快感', index)?.augmentId).not.toBe('3004');

    for (const noise of ['捐X', '技能', '攻击', '确定', '等待', '1234', '刷新']) {
      expect(matchAugmentName(noise, index), `Unexpected match for noise "${noise}"`).toBeNull();
    }
  });

  it('uses expectedRarity as a gentle tie-breaker without overriding exact matches', () => {
    const middleTypo = matchAugmentName('牙X子', index, 0.56, { expectedRarity: 'gold' });
    expect(middleTypo?.name).toBe('牙仙子');

    const exactStillWins = matchAugmentName('热舞怪兽', index, 0.56, { expectedRarity: 'gold' });
    expect(exactStillWins?.augmentId).toBe('3053');

    const kingMe = matchAugmentName('尊我为王', index);
    expect(kingMe?.augmentId).toBe('1337');
    expect(kingMe?.rarity).toBe('prismatic');
    expect(kingMe?.matchType).toBe('exact');
  });
});
