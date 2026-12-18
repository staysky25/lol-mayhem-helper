import * as https from 'https';

const directLoopbackAgent = new https.Agent({
  keepAlive: true,
  rejectUnauthorized: false
});

export interface LocalHttpResponse {
  status: number;
  body: string;
}

/**
 * Direct 127.0.0.1 HTTPS request that completely bypasses Windows system proxies
 * (Clash / v2ray / HTTP_PROXY / HTTPS_PROXY) by connecting straight to loopback.
 */
export function requestLoopbackHttps(options: {
  port: number;
  path: string;
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH';
  headers?: Record<string, string>;
  body?: unknown;
  timeoutMs?: number;
}): Promise<LocalHttpResponse> {
  return new Promise((resolve, reject) => {
    const payload = options.body !== undefined ? JSON.stringify(options.body) : undefined;
    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...(options.headers ?? {})
    };
    if (payload !== undefined) {
      headers['Content-Type'] = 'application/json; charset=utf-8';
      headers['Content-Length'] = String(Buffer.byteLength(payload, 'utf8'));
    }

    const req = https.request(
      {
        host: '127.0.0.1',
        port: options.port,
        path: options.path,
        method: options.method ?? 'GET',
        headers,
        agent: directLoopbackAgent,
        rejectUnauthorized: false,
        timeout: options.timeoutMs ?? 2500
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (d: Buffer) => chunks.push(d));
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString('utf8')
          });
        });
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error(`Loopback timeout ${options.port}${options.path}`));
    });
    req.on('error', reject);

    if (payload !== undefined) {
      req.write(payload, 'utf8');
    }
    req.end();
  });
}
