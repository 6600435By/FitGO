import { UserRole } from '@fitgo/shared-types';
import type { AuthUser } from './api';
import { dualRoleStaffHomePath } from './staff-desk';
import { clearViewMemory } from './view-memory';

const TOKEN_KEY = 'fitgo_token';
const USER_KEY = 'fitgo_user';

function storage(remember: boolean): Storage {
  return remember ? localStorage : sessionStorage;
}

function readStorage(key: string): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem(key) ?? sessionStorage.getItem(key);
}

export function saveAuth(
  token: string,
  user: AuthUser,
  opts?: { remember?: boolean },
) {
  if (typeof window === 'undefined') return;
  const remember = opts?.remember !== false;
  // Drop the other store so only one session source remains.
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
  sessionStorage.removeItem(TOKEN_KEY);
  sessionStorage.removeItem(USER_KEY);
  const store = storage(remember);
  store.setItem(TOKEN_KEY, token);
  store.setItem(USER_KEY, JSON.stringify(user));
}

export function clearAuth() {
  if (typeof window === 'undefined') return;
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
  sessionStorage.removeItem(TOKEN_KEY);
  sessionStorage.removeItem(USER_KEY);
  clearViewMemory();
}

export function getToken(): string | null {
  return readStorage(TOKEN_KEY);
}

export function getUser(): AuthUser | null {
  const raw = readStorage(USER_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as AuthUser;
  } catch {
    return null;
  }
}

/** Merge fields into the cached session user (e.g. name refresh from /auth/me). */
export function patchStoredUser(patch: Partial<AuthUser>): AuthUser | null {
  if (typeof window === 'undefined') return null;
  const prev = getUser();
  if (!prev) return null;
  const next = { ...prev, ...patch };
  if (localStorage.getItem(TOKEN_KEY)) {
    localStorage.setItem(USER_KEY, JSON.stringify(next));
  } else if (sessionStorage.getItem(TOKEN_KEY)) {
    sessionStorage.setItem(USER_KEY, JSON.stringify(next));
  }
  return next;
}

/** Client ЛК — separate app (lk.ffs.by). */
export function getClientWebUrl() {
  if (typeof process !== 'undefined') {
    const fromEnv = process.env.NEXT_PUBLIC_CLIENT_WEB_URL?.replace(/\/$/, '');
    if (fromEnv) return fromEnv;
  }
  return 'https://lk.ffs.by';
}

export function getHomePath(
  roles: UserRole[],
  flags?: {
    groupPrograms?: boolean;
    trainerStaff?: boolean;
    trainerClub?: boolean;
  },
): string {
  if (roles.includes(UserRole.SUPER_ADMIN)) return '/super-admin';
  if (roles.includes(UserRole.MANAGER)) return '/super-admin';
  if (roles.includes(UserRole.ADMIN)) return '/admin';
  const dualHome = dualRoleStaffHomePath(roles);
  if (dualHome) return dualHome;
  if (roles.includes(UserRole.TRAINER)) {
    return '/trainer';
  }
  if (roles.includes(UserRole.SPECIALIST)) return '/specialist';
  if (roles.includes(UserRole.TECH)) return '/tech';
  // Client channel is lk.ffs.by — never keep a second client UI on app.ffs.by
  return `${getClientWebUrl()}/client`;
}
