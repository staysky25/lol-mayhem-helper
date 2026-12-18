import { EventEmitter } from 'events';
import { requestLoopbackHttps } from './localHttp';

export type LiveClientStateKind = 'disconnected' | 'loading_404' | 'in_game';

export interface LiveGameSnapshot {
  state: LiveClientStateKind;
  gameTime: number;
  level: number;
  isDead: boolean;
  championName: string;
  localPlayerNames: string[];
  otherPlayerNames: string[];
}

interface RawAllGameData {
  activePlayer?: {
    summonerName?: string;
    riotIdGameName?: string;
    championStats?: unknown;
    level?: number;
  };
  allPlayers?: Array<{
    summonerName?: string;
    riotIdGameName?: string;
    championName?: string;
    rawChampionName?: string;
    isDead?: boolean;
  }>;
  gameData?: {
    gameTime?: number;
    gameMode?: string;
  };
}

/**
 * Pure classification helper for 2999 /liveclientdata/allgamedata:
 * Distinguishes "loading screen HTTP 404 / gameTime <= 0" from "game exited".
 */
export function classifyLiveClientResponse(params: {
  httpStatus: number | null;
  bodyText: string | null;
  hasGameWindow: boolean;
}): LiveGameSnapshot {
  if (params.httpStatus === null) {
    return {
      state: params.hasGameWindow ? 'loading_404' : 'disconnected',
      gameTime: 0,
      level: 0,
      isDead: false,
      championName: '',
      localPlayerNames: [],
      otherPlayerNames: []
    };
  }

  if (params.httpStatus === 404) {
    return {
      state: 'loading_404',
      gameTime: 0,
      level: 0,
      isDead: false,
      championName: '',
      localPlayerNames: [],
      otherPlayerNames: []
    };
  }

  if (params.httpStatus !== 200 || !params.bodyText) {
    return {
      state: params.hasGameWindow ? 'loading_404' : 'disconnected',
      gameTime: 0,
      level: 0,
      isDead: false,
      championName: '',
      localPlayerNames: [],
      otherPlayerNames: []
    };
  }

  try {
    const data = JSON.parse(params.bodyText) as RawAllGameData;
    const gameTime = data.gameData?.gameTime ?? 0;
    if (gameTime <= 0) {
      return {
        state: 'loading_404',
        gameTime: 0,
        level: data.activePlayer?.level ?? 1,
        isDead: false,
        championName: '',
        localPlayerNames: [],
        otherPlayerNames: []
      };
    }

    const activeSummoner = data.activePlayer?.summonerName ?? '';
    const activeRiotId = data.activePlayer?.riotIdGameName ?? '';
    const allPlayers = data.allPlayers ?? [];
    const localPlayer = allPlayers.find(
      (p) =>
        (activeSummoner && p.summonerName === activeSummoner) ||
        (activeRiotId && p.riotIdGameName === activeRiotId)
    );

    const localNames = [
      activeSummoner,
      activeRiotId,
      localPlayer?.championName ?? ''
    ].filter((s) => s.trim().length > 0);

    const otherNames: string[] = [];
    for (const p of allPlayers) {
      if (p === localPlayer) continue;
      if (p.summonerName) otherNames.push(p.summonerName);
      if (p.riotIdGameName) otherNames.push(p.riotIdGameName);
      if (p.championName && p.championName !== localPlayer?.championName) {
        otherNames.push(p.championName);
      }
    }

    return {
      state: 'in_game',
      gameTime,
      level: data.activePlayer?.level ?? 3,
      isDead: Boolean(localPlayer?.isDead),
      championName: localPlayer?.championName ?? '',
      localPlayerNames: localNames,
      otherPlayerNames: otherNames
    };
  } catch {
    return {
      state: params.hasGameWindow ? 'loading_404' : 'disconnected',
      gameTime: 0,
      level: 0,
      isDead: false,
      championName: '',
      localPlayerNames: [],
      otherPlayerNames: []
    };
  }
}

export class LiveClientWatcher extends EventEmitter {
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private hadActiveGame = false;
  private consecutiveDisconnectedCount = 0;

  private emitDebounced(snap: LiveGameSnapshot): void {
    if (snap.state === 'in_game' || snap.state === 'loading_404') {
      this.hadActiveGame = true;
      this.consecutiveDisconnectedCount = 0;
      this.emit('snapshot', snap);
      return;
    }

    // snap.state === 'disconnected'
    if (this.hadActiveGame) {
      this.consecutiveDisconnectedCount++;
      if (this.consecutiveDisconnectedCount < 4) {
        return; // Swallow transient disconnect glitches (~3.6s debounce)
      }
      this.hadActiveGame = false;
      this.consecutiveDisconnectedCount = 0;
    }
    this.emit('snapshot', snap);
  }

  public start(hasGameWindowFn: () => boolean): void {
    const poll = async () => {
      if (this.running) return;
      this.running = true;
      try {
        const res = await requestLoopbackHttps({
          port: 2999,
          path: '/liveclientdata/allgamedata',
          method: 'GET',
          timeoutMs: 1200
        });
        const snap = classifyLiveClientResponse({
          httpStatus: res.status,
          bodyText: res.body,
          hasGameWindow: hasGameWindowFn()
        });
        this.emitDebounced(snap);
      } catch {
        const snap = classifyLiveClientResponse({
          httpStatus: null,
          bodyText: null,
          hasGameWindow: hasGameWindowFn()
        });
        this.emitDebounced(snap);
      } finally {
        this.running = false;
      }
    };

    void poll();
    this.timer = setInterval(() => {
      void poll();
    }, 900);
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
