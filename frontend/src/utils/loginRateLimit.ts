const STORAGE_KEY = 'dl_login_rate_limit_v1';

export const LOGIN_MAX_ATTEMPTS = 5;
export const LOGIN_LOCKOUT_MINUTES = 15;
export const LOGIN_LOCKOUT_SECONDS = LOGIN_LOCKOUT_MINUTES * 60;

interface StoredAttemptEntry {
  failedCount: number;
  lockedUntil: number | null;
  lastFailedAt: number;
}

type AttemptMap = Record<string, StoredAttemptEntry>;

function readMap(): AttemptMap {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as AttemptMap) : {};
  } catch {
    return {};
  }
}

function writeMap(map: AttemptMap): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

export function getLockoutRemainingSeconds(key: string): number {
  if (!key) return 0;
  const map = readMap();
  const entry = map[key];
  if (!entry?.lockedUntil) return 0;
  const remainingMs = entry.lockedUntil - Date.now();
  if (remainingMs <= 0) {
    delete map[key];
    writeMap(map);
    return 0;
  }
  return Math.ceil(remainingMs / 1000);
}

export function setLockoutFromServer(
  key: string,
  retryAfterSeconds?: number,
  lockedUntilIso?: string | null
): number {
  const now = Date.now();
  let lockedUntilMs = now + LOGIN_LOCKOUT_SECONDS * 1000;
  if (lockedUntilIso) {
    const parsed = new Date(lockedUntilIso).getTime();
    if (!Number.isNaN(parsed) && parsed > now) {
      lockedUntilMs = parsed;
    }
  } else if (typeof retryAfterSeconds === 'number' && retryAfterSeconds > 0) {
    lockedUntilMs = now + retryAfterSeconds * 1000;
  }

  const map = readMap();
  map[key] = {
    failedCount: LOGIN_MAX_ATTEMPTS,
    lockedUntil: lockedUntilMs,
    lastFailedAt: now,
  };
  writeMap(map);

  return Math.max(1, Math.ceil((lockedUntilMs - now) / 1000));
}

export function recordLocalFailedAttempt(key: string): {
  locked: boolean;
  remainingAttempts: number;
  retryAfterSeconds: number;
} {
  const now = Date.now();
  const map = readMap();
  const current = map[key];

  if (current?.lockedUntil && current.lockedUntil > now) {
    return {
      locked: true,
      remainingAttempts: 0,
      retryAfterSeconds: Math.ceil((current.lockedUntil - now) / 1000),
    };
  }

  const withinWindow = current && now - current.lastFailedAt <= LOGIN_LOCKOUT_SECONDS * 1000;
  const nextCount = (withinWindow ? current.failedCount : 0) + 1;

  if (nextCount >= LOGIN_MAX_ATTEMPTS) {
    const lockedUntilMs = now + LOGIN_LOCKOUT_SECONDS * 1000;
    map[key] = {
      failedCount: nextCount,
      lockedUntil: lockedUntilMs,
      lastFailedAt: now,
    };
    writeMap(map);
    return {
      locked: true,
      remainingAttempts: 0,
      retryAfterSeconds: LOGIN_LOCKOUT_SECONDS,
    };
  }

  map[key] = {
    failedCount: nextCount,
    lockedUntil: null,
    lastFailedAt: now,
  };
  writeMap(map);
  return {
    locked: false,
    remainingAttempts: LOGIN_MAX_ATTEMPTS - nextCount,
    retryAfterSeconds: 0,
  };
}

export function clearLoginAttempts(key: string): void {
  if (!key) return;
  const map = readMap();
  if (key in map) {
    delete map[key];
    writeMap(map);
  }
}

export function formatCountdownMMSS(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}
