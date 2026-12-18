import { execFile } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { promisify } from 'util';
import { queryProcessImagePath } from '../win32/windowTracker';

const execFileAsync = promisify(execFile);

export interface LcuCredentials {
  port: number;
  token: string;
  installDir: string | null;
  source: 'cmdline' | 'lockfile';
}

export function parseLcuCmdline(cmdLine: string): { port: number; token: string } | null {
  const portMatch = cmdLine.match(/--app-port=(\d+)/);
  const tokenMatch = cmdLine.match(/--remoting-auth-token=([^\s"']+)/);
  if (!portMatch || !tokenMatch) return null;
  const port = Number.parseInt(portMatch[1], 10);
  if (!Number.isFinite(port) || port <= 0) return null;
  return { port, token: tokenMatch[1] };
}

export function parseLockfileContent(content: string): { port: number; token: string } | null {
  const parts = content.trim().split(':');
  if (parts.length < 4) return null;
  const port = Number.parseInt(parts[2], 10);
  const token = parts[3];
  if (!Number.isFinite(port) || port <= 0 || !token) return null;
  return { port, token };
}

async function readCmdlineViaCim(): Promise<{ cmdLine: string; exePath: string | null } | null> {
  if (process.platform !== 'win32') return null;
  try {
    const psCmd =
      "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8;" +
      "$p=Get-CimInstance Win32_Process -Filter \"Name='LeagueClientUx.exe'\" | Select-Object -First 1 CommandLine,ExecutablePath;" +
      "if($p){$p | ConvertTo-Json -Compress}";
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psCmd],
      { timeout: 3500, windowsHide: true, encoding: 'utf8' }
    );
    const trimmed = stdout.trim();
    if (!trimmed) return null;
    const parsed = JSON.parse(trimmed) as { CommandLine?: string; ExecutablePath?: string };
    if (!parsed.CommandLine) return null;
    return {
      cmdLine: parsed.CommandLine,
      exePath: parsed.ExecutablePath ?? null
    };
  } catch {
    return null;
  }
}

async function queryTencentLolDirFromRegistry(): Promise<string[]> {
  if (process.platform !== 'win32') return [];
  const dirs: string[] = [];
  const keys = [
    'HKCU\\Software\\Tencent\\LOL',
    'HKLM\\SOFTWARE\\WOW6432Node\\Tencent\\LOL',
    'HKLM\\SOFTWARE\\Tencent\\LOL'
  ];
  for (const key of keys) {
    try {
      const { stdout } = await execFileAsync(
        'reg.exe',
        ['query', key, '/v', 'InstallPath'],
        { timeout: 1500, windowsHide: true, encoding: 'utf8' }
      );
      const m = stdout.match(/InstallPath\s+REG_\w+\s+(.+)/i);
      if (m?.[1]) {
        const base = m[1].trim();
        dirs.push(base, path.join(base, 'LeagueClient'));
      }
    } catch {
      // key not present
    }
  }
  return dirs;
}

export async function discoverLcuCredentials(clientPid?: number): Promise<LcuCredentials | null> {
  // 1. Primary: read LeagueClientUx.exe command line (--app-port & --remoting-auth-token)
  const procInfo = await readCmdlineViaCim();
  if (procInfo) {
    const parsed = parseLcuCmdline(procInfo.cmdLine);
    if (parsed) {
      return {
        port: parsed.port,
        token: parsed.token,
        installDir: procInfo.exePath ? path.dirname(procInfo.exePath) : null,
        source: 'cmdline'
      };
    }
  }

  // 2. Fallback: lockfile from tracked client PID path or Tencent\LOL registry
  const candidateDirs: string[] = [];
  if (clientPid) {
    const exePath = queryProcessImagePath(clientPid);
    if (exePath) {
      candidateDirs.push(path.dirname(exePath));
    }
  }
  candidateDirs.push(...(await queryTencentLolDirFromRegistry()));

  for (const dir of candidateDirs) {
    const lockPath = path.join(dir, 'lockfile');
    if (fs.existsSync(lockPath)) {
      try {
        const raw = fs.readFileSync(lockPath, 'utf8');
        const parsed = parseLockfileContent(raw);
        if (parsed) {
          return {
            port: parsed.port,
            token: parsed.token,
            installDir: dir,
            source: 'lockfile'
          };
        }
      } catch {
        // lockfile may be locked or transient
      }
    }
  }

  return null;
}
