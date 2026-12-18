import { contextBridge, ipcRenderer } from 'electron';
import type {
  AppSettings,
  AugmentRarity,
  ChampSelectOverlayState,
  GameOverlayState,
  HealthStatus,
  RawAugment
} from '@shared/types';

export interface HelperElectronApi {
  onChampOverlayState: (cb: (state: ChampSelectOverlayState) => void) => () => void;
  onGameOverlayState: (cb: (state: GameOverlayState) => void) => () => void;
  onHealthUpdate: (cb: (status: HealthStatus) => void) => () => void;
  getInitialState: () => Promise<{
    settings: AppSettings;
    health: HealthStatus;
    augments: Record<string, RawAugment>;
  }>;
  updateSettings: (patch: Partial<AppSettings>) => Promise<AppSettings>;
  syncDataNow: () => Promise<{ updated: boolean; patch: string; seq: number; error?: string }>;
  triggerManualScan: () => Promise<void>;
  toggleCalibration: () => Promise<void>;
  addManualAugment: (augmentId: string) => Promise<void>;
  removePickedAugment: (augmentId: string) => Promise<void>;
}

const api: HelperElectronApi = {
  onChampOverlayState: (cb) => {
    const handler = (_ev: unknown, data: ChampSelectOverlayState) => cb(data);
    ipcRenderer.on('overlay:champ-state', handler);
    return () => ipcRenderer.removeListener('overlay:champ-state', handler);
  },
  onGameOverlayState: (cb) => {
    const handler = (_ev: unknown, data: GameOverlayState) => cb(data);
    ipcRenderer.on('overlay:game-state', handler);
    return () => ipcRenderer.removeListener('overlay:game-state', handler);
  },
  onHealthUpdate: (cb) => {
    const handler = (_ev: unknown, data: HealthStatus) => cb(data);
    ipcRenderer.on('panel:health', handler);
    return () => ipcRenderer.removeListener('panel:health', handler);
  },
  getInitialState: () => ipcRenderer.invoke('panel:get-initial'),
  updateSettings: (patch) => ipcRenderer.invoke('panel:update-settings', patch),
  syncDataNow: () => ipcRenderer.invoke('panel:sync-data'),
  triggerManualScan: () => ipcRenderer.invoke('panel:manual-scan'),
  toggleCalibration: () => ipcRenderer.invoke('panel:toggle-calibration'),
  addManualAugment: (augmentId) => ipcRenderer.invoke('panel:add-manual-augment', augmentId),
  removePickedAugment: (augmentId) => ipcRenderer.invoke('panel:remove-picked-augment', augmentId)
};

contextBridge.exposeInMainWorld('helperApi', api);

declare global {
  interface Window {
    helperApi: HelperElectronApi;
  }
}

export type { AugmentRarity };
