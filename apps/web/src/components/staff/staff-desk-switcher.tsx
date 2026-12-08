'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { getUser } from '@/lib/auth';
import {
  canSwitchStaffDesk,
  staffDeskFromPathname,
  staffDeskHomePath,
  syncStaffDeskFromPathname,
  writeStaffDesk,
  type StaffDesk,
} from '@/lib/staff-desk';
import { cn } from '@/lib/utils';

const LABELS: Record<StaffDesk, string> = {
  trainer: 'Тренер',
  spa: 'SPA',
};

type Variant = 'forma' | 'admin';

export function StaffDeskSwitcher({
  variant = 'admin',
  className,
}: {
  variant?: Variant;
  className?: string;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [roles, setRoles] = useState(() => getUser()?.roles ?? []);
  const canSwitch = canSwitchStaffDesk(roles);
  const active = staffDeskFromPathname(pathname) ?? 'trainer';

  useEffect(() => {
    setRoles(getUser()?.roles ?? []);
  }, []);

  useEffect(() => {
    if (!canSwitch) return;
    syncStaffDeskFromPathname(pathname, roles);
  }, [canSwitch, pathname, roles]);

  if (!canSwitch) return null;

  const go = (desk: StaffDesk) => {
    if (desk === active) return;
    writeStaffDesk(desk);
    router.push(staffDeskHomePath(desk));
  };

  return (
    <div
      role="group"
      aria-label="Рабочий стол"
      className={cn(
        'inline-flex shrink-0 gap-0.5 p-0.5',
        variant === 'forma'
          ? 'h-10 items-stretch rounded-2xl border border-white/10 bg-white/[0.04]'
          : 'rounded-full border border-slate-700/80 bg-slate-950/80 shadow-sm',
        className,
      )}
    >
      {(['trainer', 'spa'] as const).map((desk) => {
        const selected = active === desk;
        return (
          <button
            key={desk}
            type="button"
            aria-pressed={selected}
            onClick={() => go(desk)}
            className={cn(
              'touch-manipulation transition',
              variant === 'forma'
                ? cn(
                    'flex items-center rounded-[0.875rem] px-2 text-xs font-semibold tablet:px-2.5',
                    selected
                      ? 'bg-forma-500 text-ink'
                      : 'text-zinc-400 hover:bg-white/[0.06] hover:text-white',
                  )
                : cn(
                    'rounded-full px-3 py-1.5 text-xs font-medium',
                    selected
                      ? 'bg-fitgo-500 text-white shadow-sm'
                      : 'text-slate-500 hover:bg-slate-800/60 hover:text-slate-200',
                  ),
            )}
          >
            {LABELS[desk]}
          </button>
        );
      })}
    </div>
  );
}
