import { NextResponse, type NextRequest } from 'next/server';

function deny(status: number, error: string) {
  return NextResponse.json({ error }, { status, headers: { 'Cache-Control': 'no-store' } });
}

// The application represents one counselor. All pages, route handlers and RSC
// requests share this boundary. Only local development and loopback CI opt out.
export async function middleware(req: NextRequest) {
  const host = req.headers.get('host')?.toLowerCase() ?? '';
  const loopback = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host);
  const localDemo = loopback &&
    (process.env.NODE_ENV === 'development' || process.env.K12_LOCAL_DEMO === '1');
  const password = process.env.APP_PASSWORD;
  if (password || !localDemo) {
    if (!password || !/^[!-~]{24,}$/.test(password)) {
      return deny(503, 'Application access is not configured.');
    }
    const digest = (value: string) =>
      crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
    const [actual, expected] = await Promise.all([
      digest(req.headers.get('authorization') ?? ''),
      digest(`Basic ${btoa(`counselor:${password}`)}`),
    ]);
    const bytes = new Uint8Array(expected);
    const difference = new Uint8Array(actual).reduce((diff, byte, i) => diff | (byte ^ bytes[i]), 0);
    if (difference !== 0) {
      const res = deny(401, 'Sign in to continue.');
      res.headers.set('WWW-Authenticate', 'Basic realm="Oakridge"');
      return res;
    }
  }

  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    const origin = req.headers.get('origin');
    if (req.headers.get('sec-fetch-site') === 'cross-site' ||
        (origin && origin !== `https://${host}` && !(loopback && origin === `http://${host}`))) {
      return deny(403, 'Cross-origin requests are not allowed.');
    }
    if (Number(req.headers.get('content-length')) > 16384) {
      return deny(413, 'Request body is too large.');
    }
  }
  const response = NextResponse.next();
  response.headers.set('Cache-Control', 'private, no-store');
  return response;
}

export const config = { matcher: ['/((?!_next/static/|_next/image/|favicon.ico).*)'] };
