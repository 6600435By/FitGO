import { UserRole } from '@fitgo/shared-types';

export type StaffDesk = 'trainer' | 'spa';

export const STAFF_DESK_STORAGE_KEY = 'fitgo_staff_desk';

const DESK_HOME: Record<StaffDesk, string> = {
  trainer: '/trainer',
  spa: '/specialist',
};

export function canSwitchStaffDesk(roles: UserRole[]): boolean {
  return (
    roles.includes(UserRole.TRAINER) && roles.includes(UserRole.SPECIALIST)
  );
}

export function staffDeskHomePath(desk: StaffDesk): string {
  return DESK_HOME[desk];
}

export function staffDeskFromPathname(pathname: string | null | undefined): StaffDesk | null {
  if (!pathname) return null;
  if (pathname === '/trainer' || pathname.startsWith('/trainer/')) {
    return 'trainer';
  }
  if (pathname === '/specialist' || pathname.startsWith('/specialist/')) {
    return 'spa';
  }
  return null;
}

export function readStaffDesk(): StaffDesk | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(STAFF_DESK_STORAGE_KEY);
    if (raw === 'trainer' || raw === 'spa') return raw;
  } catch {
    /* private mode */
  }
  return null;
}

export function writeStaffDesk(desk: StaffDesk): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(STAFF_DESK_STORAGE_KEY, desk);
  } catch {
    /* private mode */
  }
}

/** Persist current cabinet so the next login opens the same desk. */
export function syncStaffDeskFromPathname(
  pathname: string | null | undefined,
  roles: UserRole[],
): void {
  if (!canSwitchStaffDesk(roles)) return;
  const desk = staffDeskFromPathname(pathname);
  if (desk) writeStaffDesk(desk);
}

/**
 * Home for dual-role staff without a higher admin desk.
 * Returns null when this helper does not apply (caller uses default routing).
 */
export function dualRoleStaffHomePath(roles: UserRole[]): string | null {
  if (
    roles.includes(UserRole.SUPER_ADMIN) ||
    roles.includes(UserRole.MANAGER) ||
    roles.includes(UserRole.ADMIN)
  ) {
    return null;
  }
  if (!canSwitchStaffDesk(roles)) return null;
  const last = readStaffDesk();
  if (last === 'spa') return DESK_HOME.spa;
  return DESK_HOME.trainer;
}
