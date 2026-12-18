import {
  extractAugmentsFromSegment,
  matchAugmentName,
  normalizeCnText,
  type IndexedAugment
} from './augmentTextMatcher';
import type { ChatAugmentEvent } from './types';

export const TRANSMUTE_AUGMENT_IDS = new Set(['1237', '1238', '1243']);

export interface ChatParseContext {
  localPlayerNames: string[];
  otherPlayerNames: string[];
  augmentIndex: IndexedAugment[];
  seenLineHashes: Set<string>;
  pendingTransmuteId?: string | null;
}

export interface ChatParseResult {
  events: ChatAugmentEvent[];
  newHashes: string[];
}

const AUGMENT_LINE_REGEX =
  /^.*(?:获得了强化符文|获得了海克斯|随机获得了|随机获得|已获得了|获得了|获得|已选择了|选择了|选择|蜕变为|蜕变成|转化为|转换成|转变为|转变成|变成了|变成|质变为|质变出|质变成|抽取了|解锁了|赋予了)\s*[:：]?\s*(.+)$/;
const EXPLICIT_PICK_VERB_REGEX = /(?:已选择了|选择了)/;
const TRANSMUTE_VERB_REGEX = /(?:质变|蜕变|转化|转变|变成)/;
const TRANSMUTE_COLON_FALLBACK_REGEX = /^.*(?:质变|蜕变|转化)\s*[:：]\s*(.+)$/;
const BRACKETED_SEGMENT_REGEX = /(?:【([^】]{2,32})】|\[([^\]]{2,32})\])/g;
const CHAT_NOISE_REGEX = /(?:已完成|击杀了|终结了|就绪|出售|撤销|迈进)/;

function chatLineDedupKey(normalizedLine: string): string {
  return normalizedLine.replace(/[^a-z0-9\u4e00-\u9fa5]/g, '');
}

function containsAnyName(normalizedLine: string, names: string[]): boolean {
  for (const n of names) {
    const nn = normalizeCnText(n);
    if (nn.length >= 2 && normalizedLine.includes(nn)) {
      return true;
    }
  }
  return false;
}

function expectedRarityForTransmute(
  pendingTransmuteId?: string | null
): 'gold' | 'prismatic' | undefined {
  if (pendingTransmuteId === '1237') return 'gold';
  if (pendingTransmuteId === '1238') return 'prismatic';
  return undefined;
}

function extractBracketedAugments(
  segment: string,
  index: IndexedAugment[],
  expectedRarity?: 'gold' | 'prismatic'
): ReturnType<typeof extractAugmentsFromSegment> {
  const results: ReturnType<typeof extractAugmentsFromSegment> = [];
  const seenIds = new Set<string>();
  BRACKETED_SEGMENT_REGEX.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = BRACKETED_SEGMENT_REGEX.exec(segment)) !== null) {
    const inner = (m[1] ?? m[2] ?? '').trim();
    if (inner === '系统' || inner === '所有人' || inner === '队伍') continue;
    const hit = matchAugmentName(
      inner,
      index,
      0.66,
      expectedRarity ? { expectedRarity } : undefined
    );
    if (hit && !seenIds.has(hit.augmentId)) {
      seenIds.add(hit.augmentId);
      results.push(hit);
    }
  }
  return results;
}

/**
 * Parses OCR text lines from the bottom-left LoL chat box to confirm picked augments
 * and capture random transformation outcomes from 质变：黄金阶 / 质变：棱彩阶 / 质变：混沌.
 */
export function parseChatAugmentLines(
  rawLines: string[],
  ctx: ChatParseContext
): ChatParseResult {
  const events: ChatAugmentEvent[] = [];
  const newHashes: string[] = [];
  const pendingTransmuteId = ctx.pendingTransmuteId ?? null;
  const expectedRarity = expectedRarityForTransmute(pendingTransmuteId);

  const tryParseCandidate = (trimmed: string): boolean => {
    if (CHAT_NOISE_REGEX.test(trimmed)) return false;
    const normLine = normalizeCnText(trimmed);
    const dedupKey = chatLineDedupKey(normLine);
    if (!dedupKey || ctx.seenLineHashes.has(dedupKey)) return false;

    const match = trimmed.match(AUGMENT_LINE_REGEX) ?? trimmed.match(TRANSMUTE_COLON_FALLBACK_REGEX);
    const subjectSegment = match
      ? normalizeCnText(trimmed.split(/已获得了|获得了|获得|已选择了|选择了|选择|变成了|变成|质变为|质变出|质变成|蜕变为|转化为|转变为/)[0] ?? '')
      : normLine;
    const hasLocalName = containsAnyName(normLine, ctx.localPlayerNames);
    const hasOtherName = containsAnyName(normLine, ctx.otherPlayerNames);
    const subjectHasLocal = containsAnyName(subjectSegment, ctx.localPlayerNames);
    const subjectHasOther = containsAnyName(subjectSegment, ctx.otherPlayerNames);

    // Ignore announcements explicitly belonging to teammates/enemies (prefer verb prefix subject on tie)
    if (subjectHasOther && !subjectHasLocal) {
      return false;
    }
    if (hasOtherName && !hasLocalName) {
      return false;
    }

    const lineHasTransmuteKeyword = TRANSMUTE_VERB_REGEX.test(normLine);
    const isExplicitNormalPick = EXPLICIT_PICK_VERB_REGEX.test(trimmed) && !lineHasTransmuteKeyword;
    const isTransmuteLine =
      lineHasTransmuteKeyword || (pendingTransmuteId !== null && !isExplicitNormalPick);

    if (match) {
      if (
        !hasLocalName &&
        !lineHasTransmuteKeyword &&
        !(pendingTransmuteId !== null && !isExplicitNormalPick) &&
        !trimmed.startsWith('[系统]') &&
        !trimmed.startsWith('【系统】') &&
        !trimmed.startsWith('你')
      ) {
        const prefix =
          trimmed.split(/已获得了|获得了|获得|已选择了|选择了|选择|变成了|变成/)[0]?.trim() ?? '';
        if (prefix.length >= 2 && ctx.localPlayerNames.length > 0) {
          return false;
        }
      }

      const payloadSegment = (match[1] ?? trimmed).replace(/[。！？.!?]+$/g, '').trim();
      let matchedAugments = extractBracketedAugments(
        payloadSegment,
        ctx.augmentIndex,
        expectedRarity
      );
      if (matchedAugments.length === 0) {
        matchedAugments = extractAugmentsFromSegment(payloadSegment, ctx.augmentIndex);
      }
      if (matchedAugments.length === 0) return false;

      ctx.seenLineHashes.add(dedupKey);
      newHashes.push(dedupKey);

      for (const aug of matchedAugments) {
        if (isTransmuteLine && TRANSMUTE_AUGMENT_IDS.has(aug.augmentId) && matchedAugments.length > 1) {
          continue;
        }
        if (pendingTransmuteId && !isExplicitNormalPick && TRANSMUTE_AUGMENT_IDS.has(aug.augmentId)) {
          continue;
        }
        events.push({
          augmentId: aug.augmentId,
          name: aug.name,
          rarity: aug.rarity,
          rawLine: trimmed,
          isTransmuteResult: isTransmuteLine && !TRANSMUTE_AUGMENT_IDS.has(aug.augmentId),
          confidence: aug.confidence
        });
      }
      return true;
    }

    // Fallback when a 质变 placeholder is actively pending: even if the verb prefix was clipped/garbled,
    // recover high-confidence non-transmute augment names (constrained by expected rarity when known).
    if (pendingTransmuteId) {
      const bracketed = extractBracketedAugments(trimmed, ctx.augmentIndex, expectedRarity);
      const fallbackHits =
        bracketed.length > 0 ? bracketed : extractAugmentsFromSegment(trimmed, ctx.augmentIndex);
      const validHits = fallbackHits.filter((aug) => {
        if (TRANSMUTE_AUGMENT_IDS.has(aug.augmentId)) return false;
        if (aug.confidence < 0.85) return false;
        if (expectedRarity && aug.rarity !== expectedRarity) return false;
        return true;
      });
      if (validHits.length === 0) return false;

      ctx.seenLineHashes.add(dedupKey);
      newHashes.push(dedupKey);

      for (const aug of validHits) {
        events.push({
          augmentId: aug.augmentId,
          name: aug.name,
          rarity: aug.rarity,
          rawLine: trimmed,
          isTransmuteResult: true,
          confidence: aug.confidence
        });
      }
      return true;
    }

    return false;
  };

  for (let i = 0; i < rawLines.length; i++) {
    const cur = rawLines[i].trim();
    if (cur.length < 4) continue;

    if (tryParseCandidate(cur)) {
      continue;
    }

    const curNorm = normalizeCnText(cur);
    if (
      containsAnyName(curNorm, ctx.otherPlayerNames) &&
      !containsAnyName(curNorm, ctx.localPlayerNames)
    ) {
      continue;
    }

    // Only attempt wrapped 2-line join if the single line yielded nothing and looks like a split announcement
    if (
      i + 1 < rawLines.length &&
      /(?:质变|蜕变|转化|获得|强化符文|海克斯|变成|抽取)/.test(cur)
    ) {
      const next = rawLines[i + 1].trim();
      if (next.length >= 2 && tryParseCandidate(`${cur} ${next}`)) {
        i++; // Skip consumed continuation line
      }
    }
  }

  return { events, newHashes };
}
