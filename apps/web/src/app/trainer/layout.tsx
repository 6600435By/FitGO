'use client';

import { UserRole } from '@fitgo/shared-types';
import type { ReactNode } from 'react';
import { useEffect, useMemo, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { AuthGuard } from '@/components/auth-guard';
import {
  AdminThemeProvider,
  AdminThemeToggle,
} from '@/components/admin/admin-theme';
import { AppShell } from '@/components/app-shell';
import { DataFreshness } from '@/components/data-freshness';
import { useFeatures } from '@/components/features-provider';
import { AppPresenceBridge } from '@/components/app-presence-bridge';
import { PushBridge } from '@/components/push-bridge';
import { StaffDeskSwitcher } from '@/components/staff/staff-desk-switcher';
import { StaffMessagesBadge } from '@/components/staff/staff-messages-badge';
import { StaffTopNavLinks } from '@/components/staff/staff-top-nav';
import { StaffTasksInbox } from '@/components/staff-tasks-inbox';
import { TrainerShell } from '@/components/trainer-shell/trainer-shell';
import { TrainerUiV2Provider } from '@/components/trainer-shell/trainer-ui-v2';
import { api, type AuthUser } from '@/lib/api';
import { getToken, getUser, saveAuth } from '@/lib/auth';
import {
  isTrainerPtOnlyPath,
  isTrainerStaffTimesheetPath,
  trainerCabinetMode,
} from '@/lib/trainer-cabinet';
import {
  readTrainerOnboardedMark,
  subscribeTrainerOnboarded,
} from '@/lib/trainer-onboarding';

type NavItem = {
  href: string;
  label: string;
  exact?: boolean;
  module?: 'trainer_calendar' | 'trainer_crm' | 'messaging';
};

const MOBILE_PRIMARY_MAX = 4;

function splitMobileNav(items: NavItem[]): {
  primary: NavItem[];
  more: NavItem[];
} {
  if (items.length <= MOBILE_PRIMARY_MAX) {
    return { primary: items, more: [] };
  }
  const preferred = [
    '/trainer',
    '/trainer/gp-schedule',
    '/trainer/my-sessions',
    '/trainer/messages',
    '/trainer/schedule',
  ];
  const primary: NavItem[] = [];
  const rest: NavItem[] = [];
  for (const href of preferred) {
    const hit = items.find((i) => i.href === href);
    if (hit && primary.length < MOBILE_PRIMARY_MAX && !primary.includes(hit)) {
      primary.push(hit);
    }
  }
  for (const item of items) {
    if (!primary.includes(item)) rest.push(item);
  }
  while (primary.length < MOBILE_PRIMARY_MAX && rest.length > 0) {
    primary.push(rest.shift()!);
  }
  return { primary, more: rest };
}

export default function TrainerLayout({ children }: { children: ReactNode }) {
  const { isEnabled, loading: featuresLoading } = useFeatures();
  const pathname = usePathname();
  const router = useRouter();
  const [user, setUser] = useState<AuthUser | null>(() => getUser());
  const [onboarded, setOnboarded] = useState<boolean | null>(() =>
    readTrainerOnboardedMark() ? true : null,
  );

  const uiV2 = isEnabled('trainer_ui_v2');
  const onWelcome = pathname.startsWith('/trainer/welcome');

  useEffect(() => {
    const token = getToken();
    if (!token) return;
    let cancelled = false;
    api
      .me(token)
      .then((fresh) => {
        if (cancelled) return;
        setUser(fresh);
        saveAuth(token, fresh);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => subscribeTrainerOnboarded(() => setOnboarded(true)), []);

  useEffect(() => {
    if (!uiV2 || featuresLoading) return;
    if (readTrainerOnboardedMark()) {
      setOnboarded(true);
      return;
    }
    const token = getToken();
    if (!token) return;
    let cancelled = false;
    api
      .staffProfileMine(token)
      .then((p) => {
        if (cancelled) return;
        if (readTrainerOnboardedMark()) {
          setOnboarded(true);
          return;
        }
        setOnboarded(Boolean(p.onboardedAt));
      })
      .catch(() => {
        if (!cancelled) setOnboarded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [uiV2, featuresLoading]);

  useEffect(() => {
    if (!uiV2 || onboarded !== false) return;
    if (onWelcome) return;
    // finish() marks locally before navigate; never bounce after that.
    if (readTrainerOnboardedMark()) {
      setOnboarded(true);
      return;
    }
    router.replace('/trainer/welcome');
  }, [uiV2, onboarded, onWelcome, router]);

  const cabinet = useMemo(() => trainerCabinetMode(user), [user]);
  const {
    groupCabinet,
    showGp,
    showPt,
    showTimesheet,
    showPtControl,
    showPayroll,
  } = cabinet;

  useEffect(() => {
    if (!user) return;
    if (groupCabinet && !showPt && isTrainerPtOnlyPath(pathname)) {
      router.replace('/trainer');
      return;
    }
    if (!showTimesheet && isTrainerStaffTimesheetPath(pathname)) {
      router.replace('/trainer');
      return;
    }
    // Journal only when cabinet mode allows it (staff PT, club PT, GP, legacy).
    if (
      !showPtControl &&
      !showGp &&
      (pathname === '/trainer/my-sessions' ||
        pathname.startsWith('/trainer/my-sessions/'))
    ) {
      router.replace('/trainer');
    }
  }, [
    user,
    groupCabinet,
    showPt,
    showGp,
    showTimesheet,
    showPtControl,
    pathname,
    router,
  ]);

  const allNavItems = useMemo(() => {
    const items: NavItem[] = [];

    if (groupCabinet) {
      items.push(
        { href: '/trainer', label: 'Главная', exact: true },
        { href: '/trainer/gp-schedule', label: 'Расписание' },
        { href: '/trainer/my-sessions', label: 'Контроль' },
      );
      if (showPt) {
        items.push(
          {
            href: '/trainer/schedule',
            label: 'Расписание ПТ',
            module: 'trainer_calendar',
          },
          {
            href: '/trainer/clients',
            label: 'Клиенты',
          },
        );
      }
      if (showTimesheet) {
        items.push({ href: '/trainer/pt-timesheet', label: 'Табель ПТ' });
      }
      if (showPayroll) {
        items.push({ href: '/trainer/payroll', label: 'ЗП' });
      }
      items.push(
        { href: '/trainer/messages', label: 'Сообщения', module: 'messaging' },
        { href: '/trainer/profile', label: 'Профиль' },
      );
    } else {
      items.push({ href: '/trainer', label: 'Обзор', exact: true });
      if (showGp) {
        items.push({
          href: '/trainer/gp-schedule',
          label: showPt ? 'Расписание ГП' : 'Мое расписание',
        });
      }
      if (showPt) {
        items.push({
          href: '/trainer/schedule',
          label: showGp ? 'Расписание ПТ' : 'Мое расписание',
          module: 'trainer_calendar',
        });
      }
      if (showGp) {
        items.push({ href: '/trainer/shifts', label: 'Смены' });
        items.push({ href: '/trainer/group-journal', label: 'Журнал групп' });
      }
      if (showTimesheet) {
        items.push({ href: '/trainer/pt-timesheet', label: 'Табель ПТ' });
      }
      if (showPtControl || (!showPt && showGp)) {
        items.push({ href: '/trainer/my-sessions', label: 'Контроль' });
      }
      if (showPt) {
        items.push({
          href: '/trainer/clients',
          label: 'Клиенты',
        });
      }
      if (showPayroll) {
        items.push({ href: '/trainer/payroll', label: 'ЗП' });
      }
      items.push(
        { href: '/trainer/messages', label: 'Сообщения', module: 'messaging' },
        { href: '/trainer/profile', label: 'Профиль' },
      );
    }

    return items.filter((item) => !item.module || isEnabled(item.module));
  }, [
    isEnabled,
    groupCabinet,
    showGp,
    showPt,
    showTimesheet,
    showPtControl,
    showPayroll,
  ]);

  const { primary, more } = useMemo(
    () => splitMobileNav(allNavItems),
    [allNavItems],
  );

  // While features resolve: never mount legacy AppShell (pilot flash). Cache in
  // FeaturesProvider usually makes uiV2 correct on first paint.
  if (featuresLoading && !uiV2) {
    return (
      <AuthGuard allowedRoles={[UserRole.TRAINER]}>
        <div
          className="forma-theme min-h-dvh bg-ink"
          aria-busy="true"
          aria-label="Загрузка"
        />
      </AuthGuard>
    );
  }

  if (uiV2) {
    // Avoid flashing the home shell while we still owe the welcome wizard.
    const gateWelcome = onboarded === false && !onWelcome;
    return (
      <AuthGuard allowedRoles={[UserRole.TRAINER]}>
        <TrainerUiV2Provider value>
          <TrainerShell>
            {gateWelcome ? (
              <div
                className="forma-theme min-h-dvh bg-ink"
                aria-busy="true"
                aria-label="Загрузка"
              />
            ) : (
              children
            )}
          </TrainerShell>
        </TrainerUiV2Provider>
      </AuthGuard>
    );
  }

  if (groupCabinet) {
    return (
      <AuthGuard allowedRoles={[UserRole.TRAINER]}>
        <AdminThemeProvider>
          <AppShell
            title="Кабинет тренера"
            navItems={primary}
            moreItems={more.length > 0 ? more : undefined}
            wide
            adminChrome
            desktopTopNav={<StaffTopNavLinks items={allNavItems} />}
            headerActions={
              <>
                <StaffDeskSwitcher variant="admin" />
                {isEnabled('messaging') ? (
                  <StaffMessagesBadge href="/trainer/messages" />
                ) : null}
                <AdminThemeToggle />
              </>
            }
          >
            <div className="mb-4 space-y-3">
              <DataFreshness canRefresh={false} />
              <PushBridge />
              <AppPresenceBridge />
            </div>
            {children}
          </AppShell>
        </AdminThemeProvider>
      </AuthGuard>
    );
  }

  return (
    <AuthGuard allowedRoles={[UserRole.TRAINER]}>
      <AppShell
        title="Кабинет тренера"
        navItems={primary}
        moreItems={more.length > 0 ? more : undefined}
        headerActions={<StaffDeskSwitcher variant="admin" />}
      >
        <div className="mb-4 space-y-3">
          <DataFreshness canRefresh={false} />
          <PushBridge />
          <AppPresenceBridge />
        </div>
        <StaffTasksInbox />
        {children}
      </AppShell>
    </AuthGuard>
  );
}
