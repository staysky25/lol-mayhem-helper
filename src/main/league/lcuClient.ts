import { EventEmitter } from 'events';
import WebSocket from 'ws';
import { discoverLcuCredentials, type LcuCredentials } from './lcuDiscovery';
import { requestLoopbackHttps } from './localHttp';

export interface LcuChampSelectSession {
  gameId: number;
  queueId?: number;
  benchEnabled?: boolean;
  benchChampions?: Array<{ championId: number; isPriority?: boolean }>;
  localPlayerCellId: number;
  myTeam: Array<{
    cellId: number;
    championId: number;
    championPickIntent?: number;
    spell1Id?: number;
    spell2Id?: number;
    summonerId?: number;
    puuid?: string;
  }>;
  timer?: {
    phase?: string;
  };
}

export interface LcuCurrentSummoner {
  summonerId: number;
  displayName?: string;
  gameName?: string;
  tagLine?: string;
}

export class LcuClient extends EventEmitter {
  private creds: LcuCredentials | null = null;
  private ws: WebSocket | null = null;
  private pollTimer: NodeJS.Timeout | null = null;
  private champSelectPollTimer: NodeJS.Timeout | null = null;
  private connecting = false;

  public getCredentials(): LcuCredentials | null {
    return this.creds;
  }

  public isConnected(): boolean {
    return this.creds !== null;
  }

  public start(getClientPid: () => number | undefined): void {
    const tick = async () => {
      if (this.connecting) return;
      if (this.creds) {
        // Quick heartbeat check to detect client restart
        try {
          await this.get('/lol-gameflow/v1/gameflow-phase');
          return;
        } catch {
          this.handleDisconnect();
        }
      }

      this.connecting = true;
      try {
        const found = await discoverLcuCredentials(getClientPid());
        if (found) {
          this.creds = found;
          this.emit('connected', found);
          this.connectWebSocket(found);
          await this.syncInitialState();
        }
      } finally {
        this.connecting = false;
      }
    };

    void tick();
    this.pollTimer = setInterval(() => {
      void tick();
    }, 2500);
  }

  public stop(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    this.stopChampSelectPolling();
    this.closeWs();
    this.creds = null;
  }

  private authHeader(creds: LcuCredentials): string {
    return 'Basic ' + Buffer.from(`riot:${creds.token}`, 'utf8').toString('base64');
  }

  public async request<T = unknown>(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH',
    apiPath: string,
    body?: unknown
  ): Promise<T> {
    if (!this.creds) throw new Error('LCU not connected');
    const res = await requestLoopbackHttps({
      port: this.creds.port,
      path: apiPath,
      method,
      headers: { Authorization: this.authHeader(this.creds) },
      body
    });
    if (res.status >= 400) {
      throw new Error(`LCU ${method} ${apiPath} -> HTTP ${res.status}`);
    }
    return res.body ? (JSON.parse(res.body) as T) : (undefined as T);
  }

  public get<T = unknown>(apiPath: string): Promise<T> {
    return this.request<T>('GET', apiPath);
  }

  public patch<T = unknown>(apiPath: string, body: unknown): Promise<T> {
    return this.request<T>('PATCH', apiPath, body);
  }

  public put<T = unknown>(apiPath: string, body: unknown): Promise<T> {
    return this.request<T>('PUT', apiPath, body);
  }

  private startChampSelectPolling(): void {
    if (this.champSelectPollTimer) return;
    const poll = async () => {
      if (!this.creds) return;
      try {
        const session = await this.get<LcuChampSelectSession>('/lol-champ-select/v1/session');
        this.emit('champ-select', session);
      } catch {
        // ignore transient 404 on phase transition
      }
    };
    void poll();
    this.champSelectPollTimer = setInterval(() => {
      void poll();
    }, 600);
  }

  private stopChampSelectPolling(): void {
    if (this.champSelectPollTimer) {
      clearInterval(this.champSelectPollTimer);
      this.champSelectPollTimer = null;
    }
  }

  private async syncInitialState(): Promise<void> {
    try {
      const phase = await this.get<string>('/lol-gameflow/v1/gameflow-phase');
      this.emit('gameflow-phase', phase);
      if (phase === 'ChampSelect') {
        this.startChampSelectPolling();
      } else {
        this.stopChampSelectPolling();
      }
    } catch {
      // ignore initial race
    }
  }

  private connectWebSocket(creds: LcuCredentials): void {
    this.closeWs();
    try {
      // Explicitly omit agent proxy options so ws connects directly to 127.0.0.1
      const ws = new WebSocket(`wss://127.0.0.1:${creds.port}/`, {
        headers: { Authorization: this.authHeader(creds) },
        rejectUnauthorized: false
      });

      ws.on('open', () => {
        ws.send(JSON.stringify([5, 'OnJsonApiEvent_lol-gameflow_v1_gameflow-phase']));
        ws.send(JSON.stringify([5, 'OnJsonApiEvent_lol-champ-select_v1_session']));
      });

      ws.on('message', (data) => {
        try {
          const parsed = JSON.parse(data.toString('utf8')) as [
            number,
            string,
            { eventType?: string; data?: unknown }
          ];
          if (!Array.isArray(parsed) || parsed[0] !== 8) return;
          const eventName = parsed[1];
          const payload = parsed[2]?.data;
          if (eventName === 'OnJsonApiEvent_lol-gameflow_v1_gameflow-phase' && typeof payload === 'string') {
            this.emit('gameflow-phase', payload);
            if (payload === 'ChampSelect') {
              this.startChampSelectPolling();
            } else {
              this.stopChampSelectPolling();
            }
          } else if (eventName === 'OnJsonApiEvent_lol-champ-select_v1_session' && payload) {
            this.emit('champ-select', payload as LcuChampSelectSession);
          }
        } catch {
          // ignore malformed event frame
        }
      });

      ws.on('close', () => {
        this.handleDisconnect();
      });
      ws.on('error', () => {
        this.handleDisconnect();
      });

      this.ws = ws;
    } catch {
      // fallback polling continues
    }
  }

  private closeWs(): void {
    if (this.ws) {
      try {
        this.ws.terminate();
      } catch {
        // ignore
      }
      this.ws = null;
    }
  }

  private handleDisconnect(): void {
    if (!this.creds) return;
    this.stopChampSelectPolling();
    this.closeWs();
    this.creds = null;
    this.emit('disconnected');
  }
}
