import * as fs from 'fs';
import * as path from 'path';
import { describe, expect, it } from 'vitest';
import { classifyLiveClientResponse } from '../src/main/league/liveClient';
import { MatchStateMachine } from '../src/main/state/matchStateMachine';
import type { RawAugment } from '@shared/types';

const augmentsPath = path.resolve(
  __dirname,
  '../resources/data/snapshot/augments.json'
);
const augments = JSON.parse(fs.readFileSync(augmentsPath, 'utf8')) as Record<string, RawAugment>;

describe('matchStateMachine & 2999 classification', () => {
  it('distinguishes loading screen HTTP 404 from game exited', () => {
    const loading = classifyLiveClientResponse({
      httpStatus: 404,
      bodyText: null,
      hasGameWindow: true
    });
    expect(loading.state).toBe('loading_404');

    const exited = classifyLiveClientResponse({
      httpStatus: null,
      bodyText: null,
      hasGameWindow: false
    });
    expect(exited.state).toBe('disconnected');
  });

  it('gates vision capture during combat and replaces 质变 via bottom-left chat watcher', () => {
    const sm = new MatchStateMachine();
    sm.onGameflowPhase('ChampSelect');
    expect(sm.phase).toBe('CHAMP_SELECT');
    sm.onGameflowPhase('InProgress');
    expect(sm.phase).toBe('LOADING');

    // Loading 404 keeps LOADING state intact
    sm.onLiveSnapshot({
      state: 'loading_404',
      gameTime: 0,
      level: 0,
      isDead: false,
      championName: '',
      localPlayerNames: [],
      otherPlayerNames: []
    });
    expect(sm.phase).toBe('LOADING');

    // Game starts at level 3 (picked = 0) -> augment scan enabled
    const t0 = 10000;
    sm.onLiveSnapshot(
      {
        state: 'in_game',
        gameTime: 5,
        level: 3,
        isDead: false,
        championName: 'Brand',
        localPlayerNames: ['PlayerA'],
        otherPlayerNames: []
      },
      t0
    );
    expect(sm.evaluateVisionGating(t0).shouldScanAugments).toBe(true);

    // User sees 质变：混沌 (1243) in slot 1, clicks it -> modal closes -> 10s chat verify opens
    sm.onAugmentCardsDetected([
      { slotIndex: 0, augmentId: '1007' },
      { slotIndex: 1, augmentId: '1243' },
      { slotIndex: 2, augmentId: '1022' }
    ]);
    sm.recordCardClick(1, t0 + 900);
    sm.onAugmentModalClosed(augments, true, t0 + 1000);
    expect(sm.pickedAugments.map((p) => p.augmentId)).toEqual(['1243']);
    expect(sm.evaluateVisionGating(t0 + 1500, true).shouldScanChat).toBe(true);
    // Combat scanning is gated OFF since picked(1) == expected(1 at level 3)!
    expect(sm.evaluateVisionGating(t0 + 1500, true).shouldScanAugments).toBe(false);

    // Chat watcher detects 质变：混沌 rolled 炼狱导管 (1045) + 易损 (1092)
    sm.applyChatAugmentEvents([
      {
        augmentId: '1045',
        name: '炼狱导管',
        rarity: 'prismatic',
        rawLine: '[系统] PlayerA 质变：混沌 获得了：炼狱导管、易损',
        isTransmuteResult: true,
        confidence: 0.96
      },
      {
        augmentId: '1092',
        name: '易损',
        rarity: 'gold',
        rawLine: '[系统] PlayerA 质变：混沌 获得了：炼狱导管、易损',
        isTransmuteResult: true,
        confidence: 0.96
      }
    ]);

    expect(sm.pickedAugments.map((p) => p.augmentId)).toEqual(['1045', '1092']);
    expect(sm.pickedAugments.every((p) => p.source === 'transmute')).toBe(true);

    // Alive at level 6 -> 0 captures during combat!
    sm.onLiveSnapshot(
      {
        state: 'in_game',
        gameTime: 180,
        level: 6,
        isDead: false,
        championName: 'Brand',
        localPlayerNames: ['PlayerA'],
        otherPlayerNames: []
      },
      t0 + 180000
    );
    const combatGate = sm.evaluateVisionGating(t0 + 180000, true);
    expect(combatGate.shouldScanAugments).toBe(false);
    expect(combatGate.shouldScanChat).toBe(false);
  });

  it('handles single-card reroll, reroll/collapse cursor zone, and rollback cleanly', () => {
    const sm = new MatchStateMachine();
    const t0 = 50000;
    sm.onGameflowPhase('InProgress');
    sm.onLiveSnapshot(
      {
        state: 'in_game',
        gameTime: 5,
        level: 3,
        isDead: false,
        championName: 'Urgot',
        localPlayerNames: ['PlayerA'],
        otherPlayerNames: []
      },
      t0
    );

    // 1. Initial 3 cards appear
    sm.onAugmentCardsDetected([
      { slotIndex: 0, augmentId: '1007' },
      { slotIndex: 1, augmentId: '1045' },
      { slotIndex: 2, augmentId: '1022' }
    ]);
    expect(sm.phase).toBe('IN_GAME_OVERLAY');

    // User hovers card 1, then moves down to click card 1's ↻ reroll button
    sm.updateCursorPosition(1, false, t0 + 100);
    expect(sm.lastCursorSlotIndex).toBe(1);
    sm.updateCursorPosition(null, true, t0 + 300);
    expect(sm.lastCursorSlotIndex).toBeNull();

    // Slot 1 rerolls -> onAugmentCardsDetected updates slots without recording any fake pick
    sm.onAugmentCardsDetected(
      [
        { slotIndex: 0, augmentId: '1007' },
        { slotIndex: 1, augmentId: '1092' },
        { slotIndex: 2, augmentId: '1022' }
      ],
      t0 + 1500
    );
    expect(sm.pickedAugments).toEqual([]);
    expect(sm.phase).toBe('IN_GAME_OVERLAY');
    expect(sm.evaluateVisionGating(t0 + 500, true).shouldScanAugments).toBe(true);

    // 2. User moves cursor to collapse button [🃏] and collapses modal -> 0 picks & quiet 5s chat backfill window
    sm.updateCursorPosition(null, true, t0 + 700);
    sm.onAugmentModalClosed(augments, true, t0 + 800);
    expect(sm.pickedAugments).toEqual([]);
    expect(sm.evaluateVisionGating(t0 + 900, true)).toEqual({
      shouldScanAugments: true,
      shouldScanChat: true,
      shouldAmbientWatch: false
    });
    // After 5s with no chat announcement of a pick, quiet backfill closes cleanly with 0 picks!
    expect(sm.evaluateVisionGating(t0 + 6000, true)).toEqual({
      shouldScanAugments: true,
      shouldScanChat: false,
      shouldAmbientWatch: false
    });

    // 3. Self-healing rollback: if a tentative cursor pick occurred on glitch at current level,
    // reopening the same cards at the same level (>20s later, no time cap) rolls back that pick!
    sm.onAugmentCardsDetected(
      [
        { slotIndex: 0, augmentId: '1007' },
        { slotIndex: 1, augmentId: '1092' },
        { slotIndex: 2, augmentId: '1022' }
      ],
      t0 + 1500
    );
    sm.recordCardClick(2, t0 + 1600);
    sm.onAugmentModalClosed(augments, true, t0 + 1800);
    expect(sm.pickedAugments).toHaveLength(1);
    expect(sm.pickedAugments[0].source).toBe('cursor');

    sm.onAugmentCardsDetected(
      [
        { slotIndex: 0, augmentId: '1007' },
        { slotIndex: 1, augmentId: '1092' },
        { slotIndex: 2, augmentId: '1022' }
      ],
      t0 + 25000
    );
    expect(sm.pickedAugments).toEqual([]);
  });

  it('never records a pick on hover-only or click-outside-then-fold and handles 质变：棱彩阶 cleanly', () => {
    const sm = new MatchStateMachine();
    const t0 = 70000;
    sm.onGameflowPhase('InProgress');
    sm.onLiveSnapshot(
      {
        state: 'in_game',
        gameTime: 10,
        level: 3,
        isDead: false,
        championName: 'Yasuo',
        localPlayerNames: ['PlayerA'],
        otherPlayerNames: []
      },
      t0
    );

    sm.onAugmentCardsDetected(
      [
        { slotIndex: 0, augmentId: '1007' },
        { slotIndex: 1, augmentId: '1238' }, // 质变：棱彩阶
        { slotIndex: 2, augmentId: '1022' }
      ],
      t0 + 100
    );

    // 1. User only hovers card 1, never clicks, then folds -> 0 picks, stays scannable + 5s quiet chat backfill
    sm.updateCursorPosition(1, false, t0 + 200);
    const hoverFoldPick = sm.onAugmentModalClosed(augments, true, t0 + 500);
    expect(hoverFoldPick).toBeNull();
    expect(sm.pickedAugments).toEqual([]);
    expect(sm.evaluateVisionGating(t0 + 600, true)).toEqual({
      shouldScanAugments: true,
      shouldScanChat: true,
      shouldAmbientWatch: false
    });
    expect(sm.evaluateVisionGating(t0 + 5600, true)).toEqual({
      shouldScanAugments: true,
      shouldScanChat: false,
      shouldAmbientWatch: false
    });

    // 2. Reopen cards, user accidentally clicks card 0 area then clicks outside/fold -> 0 picks
    sm.onAugmentCardsDetected(
      [
        { slotIndex: 0, augmentId: '1007' },
        { slotIndex: 1, augmentId: '1238' },
        { slotIndex: 2, augmentId: '1022' }
      ],
      t0 + 1000
    );
    sm.recordCardClick(0, t0 + 1100);
    sm.recordNonPickControlClick();
    expect(sm.onAugmentModalClosed(augments, true, t0 + 1200)).toBeNull();
    expect(sm.pickedAugments).toEqual([]);

    // 3. Reopen cards, genuinely click 1238 -> chatVerify stays open for 60s & stops automatically once resolved
    sm.onAugmentCardsDetected(
      [
        { slotIndex: 0, augmentId: '1007' },
        { slotIndex: 1, augmentId: '1238' },
        { slotIndex: 2, augmentId: '1022' }
      ],
      t0 + 2000
    );
    sm.recordCardClick(1, t0 + 2100);
    const picked = sm.onAugmentModalClosed(augments, true, t0 + 2300);
    expect(picked?.augmentId).toBe('1238');
    expect(sm.getPendingTransmuteId()).toBe('1238');
    expect(sm.evaluateVisionGating(t0 + 47000, true).shouldScanChat).toBe(true);

    sm.applyChatAugmentEvents([
      {
        augmentId: '1045',
        name: '炼狱导管',
        rarity: 'prismatic',
        rawLine: '[系统] PlayerA 质变为【炼狱导管】',
        isTransmuteResult: true,
        confidence: 0.96
      },
      {
        augmentId: '1092',
        name: '易损',
        rarity: 'gold',
        rawLine: '[系统] PlayerA 质变为【易损】',
        isTransmuteResult: true,
        confidence: 0.9
      }
    ]);
    // 1238 only yields 1 result (1045); second line must NOT append a spurious bonus pick
    expect(sm.pickedAugments.map((p) => p.augmentId)).toEqual(['1045']);
    expect(sm.getPendingTransmuteId()).toBeNull();
    // Auto-stops chat watcher once resolved
    expect(sm.evaluateVisionGating(t0 + 47100, true).shouldScanChat).toBe(false);
  });

  it('protects post-pick shop/ground click race, reroll clears, and transient pending slot flickers', () => {
    const sm = new MatchStateMachine();
    const t0 = 120000;
    sm.onGameflowPhase('InProgress');
    sm.onLiveSnapshot(
      {
        state: 'in_game',
        gameTime: 25,
        level: 3,
        isDead: false,
        championName: 'Draven',
        localPlayerNames: ['PlayerA'],
        otherPlayerNames: []
      },
      t0
    );

    // 1. Live race: user clicks card 1 (1045), modal hides, user immediately clicks shop/ground 250ms later
    sm.onAugmentCardsDetected(
      [
        { slotIndex: 0, augmentId: '1007' },
        { slotIndex: 1, augmentId: '1045' },
        { slotIndex: 2, augmentId: '1022' }
      ],
      t0 + 100
    );
    sm.recordCardClick(1, t0 + 500);
    // Transient pending=[1] flicker drops slot 1 temporarily -> must keep slot 1 & locked click!
    sm.onAugmentCardsDetected(
      [
        { slotIndex: 0, augmentId: '1007' },
        { slotIndex: 2, augmentId: '1022' }
      ],
      t0 + 650
    );
    // Shop/ground click 250ms after card click must NOT wipe the locked card pick
    sm.recordOutsideClick(t0 + 750);
    const racePick = sm.onAugmentModalClosed(augments, true, t0 + 1600);
    expect(racePick?.augmentId).toBe('1045');
    // Normal (non-transmute) pick opens a brief 6s verification window and stops immediately once chat confirms
    expect(sm.evaluateVisionGating(t0 + 1700, true).shouldScanChat).toBe(true);
    sm.applyChatAugmentEvents([
      {
        augmentId: '1045',
        name: '炼狱导管',
        rarity: 'prismatic',
        rawLine: '00:26 PlayerA（Draven）已选择了炼狱导管。',
        isTransmuteResult: false,
        confidence: 1
      }
    ]);
    expect(sm.pickedAugments[0].source).toBe('chat');
    expect(sm.evaluateVisionGating(t0 + 1800, true).shouldScanChat).toBe(false);

    // 2. Stale card click followed >1s later by outside click clears cleanly without recording
    sm.onLiveSnapshot(
      {
        state: 'in_game',
        gameTime: 220,
        level: 7,
        isDead: false,
        championName: 'Draven',
        localPlayerNames: ['PlayerA'],
        otherPlayerNames: []
      },
      t0 + 200000
    );
    sm.onAugmentCardsDetected(
      [
        { slotIndex: 0, augmentId: '1092' },
        { slotIndex: 1, augmentId: '1087' },
        { slotIndex: 2, augmentId: '1058' }
      ],
      t0 + 200100
    );
    sm.recordCardClick(0, t0 + 200200);
    sm.recordOutsideClick(t0 + 201400);
    expect(sm.onAugmentModalClosed(augments, true, t0 + 201600)).toBeNull();

    // 3. Explicit reroll click immediately clears prior card click
    sm.onAugmentCardsDetected(
      [
        { slotIndex: 0, augmentId: '1092' },
        { slotIndex: 1, augmentId: '1087' },
        { slotIndex: 2, augmentId: '1058' }
      ],
      t0 + 202000
    );
    sm.recordCardClick(1, t0 + 202100);
    sm.recordRerollClick();
    expect(sm.onAugmentModalClosed(augments, true, t0 + 202300)).toBeNull();
  });

  it('preserves CHAMP_SELECT across 2999 disconnected polls while resetting after leaving an active match', () => {
    const sm = new MatchStateMachine();
    sm.onGameflowPhase('ChampSelect');
    expect(sm.phase).toBe('CHAMP_SELECT');

    // Repeated 900ms 2999-disconnected polls during lobby/champ-select must NOT clear CHAMP_SELECT
    for (let i = 0; i < 5; i++) {
      sm.onLiveSnapshot({
        state: 'disconnected',
        gameTime: 0,
        level: 0,
        isDead: false,
        championName: '',
        localPlayerNames: [],
        otherPlayerNames: []
      });
      expect(sm.phase).toBe('CHAMP_SELECT');
    }

    // Once entering an active match and later disconnecting, it resets back to IDLE
    sm.onLiveSnapshot({
      state: 'in_game',
      gameTime: 10,
      level: 3,
      isDead: false,
      championName: 'Fiora',
      localPlayerNames: ['PlayerA'],
      otherPlayerNames: []
    });
    expect(sm.phase).toBe('IN_GAME_SLEEP');

    sm.onLiveSnapshot({
      state: 'disconnected',
      gameTime: 0,
      level: 0,
      isDead: false,
      championName: '',
      localPlayerNames: [],
      otherPlayerNames: []
    });
    expect(sm.phase).toBe('IDLE');
  });

  it('retains lastSeenCardSlots & locked click across empty debounce frames and counts 质变：混沌 as 1 round', () => {
    const sm = new MatchStateMachine();
    const t0 = 90000;
    sm.onGameflowPhase('InProgress');
    sm.onLiveSnapshot(
      {
        state: 'in_game',
        gameTime: 10,
        level: 3,
        isDead: false,
        championName: 'Fiora',
        localPlayerNames: ['PlayerA'],
        otherPlayerNames: []
      },
      t0
    );

    // 1. Cards detected -> user clicks card 1 -> cards vanish immediately (empty=[] debounce)
    // and user moves mouse down without clicking -> click lock MUST survive!
    sm.onAugmentCardsDetected(
      [
        { slotIndex: 0, augmentId: '1007' },
        { slotIndex: 1, augmentId: '1243' }, // 质变：混沌
        { slotIndex: 2, augmentId: '1022' }
      ],
      t0 + 100
    );
    sm.recordCardClick(1, t0 + 200);
    sm.onAugmentCardsDetected([], t0 + 400);
    sm.updateCursorPosition(null, true, t0 + 500);

    const recorded = sm.onAugmentModalClosed(augments, true, t0 + 800);
    expect(recorded?.augmentId).toBe('1243');
    expect(sm.pickedAugments.map((p) => p.augmentId)).toEqual(['1243']);

    // Chat confirms 2 augments from 质变：混沌 -> 2 entries displayed, but only 1 completed round!
    sm.applyChatAugmentEvents([
      {
        augmentId: '1045',
        name: '炼狱导管',
        rarity: 'prismatic',
        rawLine: '[系统] PlayerA 质变：混沌 获得了：炼狱导管、易损',
        isTransmuteResult: true,
        confidence: 0.96
      },
      {
        augmentId: '1092',
        name: '易损',
        rarity: 'gold',
        rawLine: '[系统] PlayerA 质变：混沌 获得了：炼狱导管、易损',
        isTransmuteResult: true,
        confidence: 0.96
      }
    ]);
    expect(sm.pickedAugments.map((p) => p.augmentId)).toEqual(['1045', '1092']);
    expect(sm.getCompletedPickCount()).toBe(1);

    // At level 7 (expected 2) while dead, shouldScanAugments MUST still be true!
    sm.onLiveSnapshot(
      {
        state: 'in_game',
        gameTime: 240,
        level: 7,
        isDead: true,
        championName: 'Fiora',
        localPlayerNames: ['PlayerA'],
        otherPlayerNames: []
      },
      t0 + 240000
    );
    expect(sm.evaluateVisionGating(t0 + 240100, true).shouldScanAugments).toBe(true);

    // 2. Clicking non-pick control (collapse [🃏]) records 0 picks & keeps scan active
    sm.onAugmentCardsDetected(
      [
        { slotIndex: 0, augmentId: '1001' },
        { slotIndex: 1, augmentId: '1002' },
        { slotIndex: 2, augmentId: '1003' }
      ],
      t0 + 241000
    );
    sm.updateCursorPosition(1, false, t0 + 241100);
    sm.recordNonPickControlClick();
    const collapsedPick = sm.onAugmentModalClosed(augments, true, t0 + 241200);
    expect(collapsedPick).toBeNull();
    expect(sm.getCompletedPickCount()).toBe(1);

    // 3. Different cards at the same level NEVER roll back a different unconfirmed pick
    sm.onAugmentCardsDetected(
      [
        { slotIndex: 0, augmentId: '1001' },
        { slotIndex: 1, augmentId: '1002' },
        { slotIndex: 2, augmentId: '1003' }
      ],
      t0 + 242000
    );
    sm.recordCardClick(0, t0 + 242100);
    sm.onAugmentModalClosed(augments, true, t0 + 242300);
    expect(sm.pickedAugments.map((p) => p.augmentId)).toEqual(['1045', '1092', '1001']);

    // Different offering appears -> '1001' is NOT rolled back!
    sm.onAugmentCardsDetected(
      [
        { slotIndex: 0, augmentId: '1010' },
        { slotIndex: 1, augmentId: '1011' },
        { slotIndex: 2, augmentId: '1012' }
      ],
      t0 + 243000
    );
    expect(sm.pickedAugments.map((p) => p.augmentId)).toEqual(['1045', '1092', '1001']);
  });

  it('restores prior picked augments on mid-game restart without overwriting live picks', () => {
    const sm = new MatchStateMachine();
    sm.restorePickedAugments([
      {
        augmentId: '1053',
        name: '科学狂人',
        rarity: 'gold',
        source: 'cursor',
        pickedAtLevel: 3
      },
      {
        augmentId: '2096',
        name: '小小的额外帮助',
        rarity: 'silver',
        source: 'cursor',
        pickedAtLevel: 7
      }
    ]);
    expect(sm.getCompletedPickCount()).toBe(2);
    expect(sm.pickedAugments.map((p) => p.augmentId)).toEqual(['1053', '2096']);

    // Does not overwrite once live picks already exist
    sm.restorePickedAugments([
      {
        augmentId: '9999',
        name: '旧记录',
        rarity: 'silver',
        source: 'manual',
        pickedAtLevel: 1
      }
    ]);
    expect(sm.pickedAugments.map((p) => p.augmentId)).toEqual(['1053', '2096']);
  });

  it('keeps ambient_watch enabled while alive or after level cap so K/DA bonus modals are caught', () => {
    const sm = new MatchStateMachine();
    const t0 = 300000;
    sm.onGameflowPhase('InProgress');
    sm.onLiveSnapshot(
      {
        state: 'in_game',
        gameTime: 300,
        level: 8,
        isDead: false,
        championName: 'Ahri',
        localPlayerNames: ['PlayerA'],
        otherPlayerNames: []
      },
      t0
    );
    sm.restorePickedAugments([
      {
        augmentId: '1045',
        name: '炼狱导管',
        rarity: 'prismatic',
        source: 'cursor',
        pickedAtLevel: 3
      },
      {
        augmentId: '1092',
        name: '易损',
        rarity: 'gold',
        source: 'cursor',
        pickedAtLevel: 7
      }
    ]);

    // Alive at level 8 with 2/2 expected augments picked -> ambient watch must stay ON for K/DA bonus cards!
    expect(sm.evaluateVisionGating(t0 + 100, true)).toEqual({
      shouldScanAugments: false,
      shouldScanChat: false,
      shouldAmbientWatch: true
    });

    // K/DA 4-card quest completes mid-fight -> ambient watch detects cards & wakes IN_GAME_OVERLAY
    sm.onAugmentCardsDetected(
      [
        { slotIndex: 0, augmentId: '1007' },
        { slotIndex: 1, augmentId: '1337' }, // 尊我为王
        { slotIndex: 2, augmentId: '1022' }
      ],
      t0 + 500
    );
    expect(sm.phase).toBe('IN_GAME_OVERLAY');
    expect(sm.evaluateVisionGating(t0 + 600, true)).toEqual({
      shouldScanAugments: true,
      shouldScanChat: false,
      shouldAmbientWatch: false
    });

    sm.recordCardClick(1, t0 + 700);
    const bonusPick = sm.onAugmentModalClosed(augments, true, t0 + 900);
    expect(bonusPick?.augmentId).toBe('1337');
    expect(sm.getCompletedPickCount()).toBe(3);

    // Even at level 18 with >=4 picks (or 5th K/DA pick), ambient watch still stays active in-game!
    sm.onLiveSnapshot(
      {
        state: 'in_game',
        gameTime: 900,
        level: 18,
        isDead: false,
        championName: 'Ahri',
        localPlayerNames: ['PlayerA'],
        otherPlayerNames: []
      },
      t0 + 600000
    );
    expect(sm.evaluateVisionGating(t0 + 600100, true)).toEqual({
      shouldScanAugments: false,
      shouldScanChat: false,
      shouldAmbientWatch: true
    });
  });

  it('backfills missed picks from chat, corrects mis-locked cursor transmutes, and keeps chat-confirmed picks on reopen', () => {
    const sm = new MatchStateMachine();
    const t0 = 400000;
    sm.onGameflowPhase('InProgress');
    sm.onLiveSnapshot(
      {
        state: 'in_game',
        gameTime: 240,
        level: 3,
        isDead: false,
        championName: '暗裔剑魔',
        localPlayerNames: ['afojs', '暗裔剑魔'],
        otherPlayerNames: []
      },
      t0
    );

    // 1. Rare missed click -> modal closes with no pick -> 5s quiet chat backfill records from chat!
    sm.onAugmentCardsDetected(
      [
        { slotIndex: 0, augmentId: '1007' },
        { slotIndex: 1, augmentId: '1036' },
        { slotIndex: 2, augmentId: '1022' }
      ],
      t0 + 100
    );
    expect(sm.onAugmentModalClosed(augments, true, t0 + 300)).toBeNull();
    expect(sm.evaluateVisionGating(t0 + 500, true).shouldScanChat).toBe(true);
    sm.applyChatAugmentEvents([
      {
        augmentId: '1036',
        name: '火上浇油',
        rarity: 'gold',
        rawLine: '04:04 afojs（暗裔剑魔）已选择了火上浇油。',
        isTransmuteResult: false,
        confidence: 1
      }
    ]);
    expect(sm.pickedAugments.map((p) => `${p.augmentId}:${p.source}`)).toEqual(['1036:chat']);

    // 2. Next round: user accidentally locks wrong 质变 placeholder (1238), chat explicitly says 已选择了1045 -> corrects placeholder!
    sm.onLiveSnapshot(
      {
        state: 'in_game',
        gameTime: 400,
        level: 7,
        isDead: false,
        championName: '暗裔剑魔',
        localPlayerNames: ['afojs', '暗裔剑魔'],
        otherPlayerNames: []
      },
      t0 + 100000
    );
    sm.onAugmentCardsDetected(
      [
        { slotIndex: 0, augmentId: '1238' },
        { slotIndex: 1, augmentId: '1045' },
        { slotIndex: 2, augmentId: '1092' }
      ],
      t0 + 100100
    );
    sm.recordCardClick(0, t0 + 100200);
    sm.onAugmentModalClosed(augments, true, t0 + 100300);
    expect(sm.getPendingTransmuteId()).toBe('1238');
    sm.applyChatAugmentEvents([
      {
        augmentId: '1045',
        name: '炼狱导管',
        rarity: 'prismatic',
        rawLine: '06:40 afojs（暗裔剑魔）已选择了炼狱导管。',
        isTransmuteResult: false,
        confidence: 1
      }
    ]);
    expect(sm.getPendingTransmuteId()).toBeNull();
    expect(sm.pickedAugments.map((p) => `${p.augmentId}:${p.source}`)).toEqual([
      '1036:chat',
      '1045:chat'
    ]);

    // 3. Reopening cards containing a chat-confirmed pick never rolls it back; unconfirmed cursor guess still rolls back
    sm.onAugmentCardsDetected(
      [
        { slotIndex: 0, augmentId: '1045' },
        { slotIndex: 1, augmentId: '1092' },
        { slotIndex: 2, augmentId: '1007' }
      ],
      t0 + 101000
    );
    expect(sm.pickedAugments.map((p) => `${p.augmentId}:${p.source}`)).toEqual([
      '1036:chat',
      '1045:chat'
    ]);
  });
});
