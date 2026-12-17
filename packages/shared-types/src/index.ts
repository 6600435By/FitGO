import type {
  VisitKind as VisitKindT,
  VisitVerificationStatus as VisitVerificationStatusT,
} from './visit-kind';

export enum UserRole {
  CLIENT = 'CLIENT',
  TRAINER = 'TRAINER',
  SPECIALIST = 'SPECIALIST',
  TECH = 'TECH',
  ADMIN = 'ADMIN',
  MANAGER = 'MANAGER',
  SUPER_ADMIN = 'SUPER_ADMIN',
}

export enum AdminPermission {
  DASHBOARD_VIEW = 'DASHBOARD_VIEW',
  CLIENTS_VIEW = 'CLIENTS_VIEW',
  CLIENTS_MESSAGE = 'CLIENTS_MESSAGE',
  AT_RISK_VIEW = 'AT_RISK_VIEW',
  FUNNEL_VIEW = 'FUNNEL_VIEW',
  REPORTS_VIEW = 'REPORTS_VIEW',
  REPORTS_EDIT = 'REPORTS_EDIT',
  SETTINGS_BRANDING = 'SETTINGS_BRANDING',
  NOTIFICATIONS_SEND = 'NOTIFICATIONS_SEND',
}

export enum AdminTaskStatus {
  OPEN = 'OPEN',
  IN_PROGRESS = 'IN_PROGRESS',
  DONE = 'DONE',
  CANCELLED = 'CANCELLED',
}

export enum AdminTaskPriority {
  LOW = 'LOW',
  NORMAL = 'NORMAL',
  HIGH = 'HIGH',
  URGENT = 'URGENT',
}

export enum MembershipStatus {
  ACTIVE = 'ACTIVE',
  EXPIRED = 'EXPIRED',
  FROZEN = 'FROZEN',
  PENDING = 'PENDING',
}

export enum SessionType {
  GROUP = 'GROUP',
  PERSONAL = 'PERSONAL',
  SPA = 'SPA',
}

export interface Club {
  id: string;
  name: string;
  slug: string;
  address?: string;
}

export interface UserProfile {
  id: string;
  externalId?: string;
  clubId: string;
  email: string;
  phone?: string;
  firstName: string;
  lastName: string;
  roles: UserRole[];
}

export interface MembershipServiceQuota {
  name: string;
  remaining?: number;
  total?: number;
  unlimited?: boolean;
}

/** One ЧленствоПакетУслуг from GET /packages (абонемент or massage block). */
export interface ClientMembershipPackage {
  id: string;
  name: string;
  /** Raw status from 1C (ACTIVE / PENDING / FROZEN / …). */
  status: string;
  /** Normalized MembershipStatus for UI. */
  normalizedStatus: MembershipStatus;
  /** membership = абонемент зала; package = блок услуг (массаж, ПТ, …). */
  kind?: 'membership' | 'package';
  validFrom?: string;
  validUntil?: string;
  visitsRemaining?: number;
  visitsTotal?: number;
  freezeAllowed?: boolean;
  serviceQuotas: MembershipServiceQuota[];
}

export interface Membership {
  id: string;
  name: string;
  status: MembershipStatus;
  visitsRemaining?: number;
  visitsTotal?: number;
  validFrom: string;
  validUntil: string;
  /** Included services / package quotas from 1C */
  services?: MembershipServiceQuota[];
  /** Personal account balance (client-level in 1C; carried on membership DTO for card UI) */
  accountBalance?: number;
  debtAmount?: number;
  currency?: string;
  /** Whether this membership tariff supports freeze (hide UI when false) */
  freezeAllowed?: boolean;
  /** Remaining freeze days when freezeAllowed */
  freezeDaysRemaining?: number;
  /** Total freeze days in tariff when known */
  freezeDaysTotal?: number;
  /** End of current freeze window when status is FROZEN */
  frozenUntil?: string;
  /** 1C document id after SPA consume/sale (ИдентификаторЗанятия) */
  docId?: string;
  /** 1C document number after SPA consume/sale */
  docNumber?: string;
}

export interface FreezeMembershipRequest {
  days: number;
  /** ISO date YYYY-MM-DD; default today */
  fromDate?: string;
}

export type ClubCrmLinkStatus = 'LINKED' | 'PENDING_CRM';

/** Runtime product modules (nav/API gates). Not agent workstream B0–B10. */
export type ProductModuleKey =
  | 'club_ops'
  | 'group_classes'
  | 'membership_read'
  | 'club_card'
  | 'membership_shop'
  | 'trainer_crm'
  | 'trainer_calendar'
  | 'pt_sheet'
  | 'session_timer'
  | 'spa_booking'
  | 'club_admin'
  | 'messaging'
  | 'engagement'
  | 'wearables'
  | 'trainer_ui_v2'
  | 'trainer_pt_control';

export interface ProductModuleDefinition {
  key: ProductModuleKey;
  label: string;
  description: string;
  defaultEnabled: boolean;
  /** Client/trainer/admin path prefixes gated by this module */
  surfaces: string[];
  /**
   * When true and the module is globally OFF, listed user ids in
   * AppFeatureFlags.pilots[key] still get the module via GET /features.
   */
  pilotable?: boolean;
}

/** Pilot allow-lists keyed by product module (user ids). */
export type ModulePilotsState = Partial<Record<ProductModuleKey, string[]>>;

export const PRODUCT_MODULE_CATALOG: ProductModuleDefinition[] = [
  {
    key: 'club_ops',
    label: 'Клуб и профиль',
    description: 'Выбор клуба, профиль, базовый ЛК',
    defaultEnabled: true,
    surfaces: ['/client', '/client/profile'],
  },
  {
    key: 'group_classes',
    label: 'Групповые занятия',
    description: 'Расписание, запись, мои записи, лист ожидания',
    defaultEnabled: true,
    surfaces: [
      '/client/schedule',
      '/client/bookings',
      '/client/booking-history',
      '/admin/schedule',
    ],
  },
  {
    key: 'membership_read',
    label: 'Абонемент (чтение)',
    description: 'Статус абонемента, услуги, лицевой счёт из 1С',
    defaultEnabled: true,
    surfaces: [],
  },
  {
    key: 'club_card',
    label: 'Карта доступа',
    description: 'Штрихкод 1С и визиты',
    defaultEnabled: true,
    surfaces: ['/client/card', '/client/visits'],
  },
  {
    key: 'membership_shop',
    label: 'Покупка абонемента',
    description: 'Каталог продуктов и онлайн-оплата',
    defaultEnabled: false,
    surfaces: ['/client/products'],
  },
  {
    key: 'trainer_crm',
    label: 'CRM тренера',
    description: 'Roster клиентов тренера',
    defaultEnabled: true,
    surfaces: ['/trainer/clients'],
  },
  {
    key: 'trainer_calendar',
    label: 'Календарь тренера',
    description: 'Слоты и расписание персональных',
    defaultEnabled: true,
    surfaces: ['/trainer/schedule', '/client/schedule/personal'],
  },
  {
    key: 'pt_sheet',
    label: 'Лист ПТ',
    description: 'План/факт персональной тренировки',
    defaultEnabled: true,
    surfaces: [
      '/trainer/sessions',
      '/client/personal-bookings',
      '/admin/pt-timesheet',
    ],
  },
  {
    key: 'session_timer',
    label: 'Таймер сессии',
    description: 'Workout timer на тренировке',
    defaultEnabled: true,
    surfaces: [],
  },
  {
    key: 'spa_booking',
    label: 'SPA-запись',
    description: 'Массаж, анализ состава тела, расписание специалистов',
    defaultEnabled: true,
    surfaces: [
      '/specialist/schedule',
      '/client/schedule/spa',
      '/admin/spa',
    ],
  },
  {
    key: 'club_admin',
    label: 'Админка клуба',
    description: 'Дашборд, отчёты, воронка, at-risk, контроль записей',
    defaultEnabled: true,
    surfaces: [
      '/admin',
      '/admin/tasks',
      '/admin/booking-control',
      '/admin/sales',
      '/admin/payroll',
      '/admin/reports',
      '/admin/at-risk',
      '/admin/funnel',
      '/admin/pending-crm',
      '/admin/staff-roster',
    ],
  },
  {
    key: 'messaging',
    label: 'Сообщения',
    description: 'Чат и уведомления',
    defaultEnabled: true,
    surfaces: [
      '/client/notifications',
      '/trainer/messages',
      '/admin/notifications',
    ],
  },
  {
    key: 'engagement',
    label: 'Достижения',
    description: 'Геймификация, лиги, челленджи, рефералы',
    defaultEnabled: true,
    surfaces: ['/client/engagement', '/client/workouts', '/client/referral'],
  },
  {
    key: 'wearables',
    label: 'Носимые устройства',
    description: 'Apple Health / Google Fit (пока stub)',
    defaultEnabled: false,
    surfaces: ['/client/wearables'],
  },
  {
    key: 'trainer_ui_v2',
    label: 'Forma Coach (новый кабинет тренера)',
    description:
      'Оболочка Forma, онбординг и новый UI /trainer. Глобально OFF + список пилота в /super-admin/modules; откат — убрать тренера из пилота или выключить модуль.',
    defaultEnabled: false,
    surfaces: ['/trainer'],
    pilotable: true,
  },
  {
    key: 'trainer_pt_control',
    label: 'Контроль ПТ тренера (основание 1С)',
    description:
      'Запись ПТ штатного тренера → SessionApproval, автопривязка документа 1С, ЗП только после подтверждения админа и привязки документа. Записи с 2026-01-01: без двойной выплаты с Onex/продажей.',
    defaultEnabled: false,
    surfaces: ['/trainer/schedule', '/admin/booking-control'],
  },
];

export const DEFAULT_PRODUCT_MODULES: Record<ProductModuleKey, boolean> =
  Object.fromEntries(
    PRODUCT_MODULE_CATALOG.map((m) => [m.key, m.defaultEnabled]),
  ) as Record<ProductModuleKey, boolean>;

export type ProductModulesState = Record<ProductModuleKey, boolean>;

export type {
  VisitBasisType,
  VisitKind,
  VisitVerificationStatus,
} from './visit-kind';
export {
  VISIT_KIND_LABELS,
  classifyVisitKind,
  isVerifiedVisitStatus,
  parseVisitKind,
} from './visit-kind';

export interface Visit {
  id: string;
  date: string;
  checkIn?: string;
  checkOut?: string;
  clubName: string;
  title?: string;
  sessionType?: SessionType;
  source?: '1c' | 'fitgo';
  /** Classified visit type (gym / group / PT / spa / …). */
  kind?: VisitKindT;
  /** How the visit was verified for gamification / history trust. */
  verification?: VisitVerificationStatusT;
  /** FitGO booking id when the event comes from an app booking. */
  bookingId?: string;
  /** Client may self-confirm attendance (group only, no 1C check-in). */
  canSelfConfirm?: boolean;
}

export interface VisitDynamicsWeek {
  weekStart: string;
  count: number;
  byKind: Partial<Record<VisitKindT, number>>;
}

export interface VisitDynamicsHeatmapDay {
  date: string;
  count: number;
}

export interface ClientVisitsResponse {
  visits: Visit[];
  from: string;
  to: string;
  dynamics: {
    byWeek: VisitDynamicsWeek[];
    heatmap: VisitDynamicsHeatmapDay[];
    totalsByKind: Partial<Record<VisitKindT, number>>;
  };
}

export interface AccessCard {
  id: string;
  barcode: string;
  clientName: string;
  clubName: string;
}

export interface ClubCardView {
  id: string;
  barcode: string;
  /** Barcode symbology (e.g. CODE128 for 13-digit club cards) */
  barcodeFormat?: 'CODE128' | 'PDF417' | 'QR';
  clientName: string;
  clubName: string;
  membership: Membership | null;
  walletUrl?: string;
  stripImageId?: string;
  syncedAt: string;
  source: '1c' | 'fitgo';
}

export interface ScheduleSlot {
  id: string;
  title: string;
  type: SessionType;
  serviceId?: string;
  trainerId?: string;
  trainerName?: string;
  startAt: string;
  endAt: string;
  capacity: number;
  booked: number;
  available: boolean;
  /** Forma / 1C room title (e.g. Групповой зал малый). */
  roomTitle?: string;
  /** FitGO: клиент персональной тренировки (для ссылки тренера) */
  clientId?: string;
  waitlist?: {
    open: boolean;
    count: number;
    userPosition?: number;
    userStatus?: 'WAITING' | 'NOTIFIED';
    isFirstInQueue?: boolean;
    canConfirm?: boolean;
  };
}

export interface GroupClassWaitlistEntry {
  id: string;
  sessionId: string;
  title: string;
  trainerName?: string;
  startAt: string;
  endAt: string;
  position: number;
  status: 'WAITING' | 'NOTIFIED' | 'CONFIRMED' | 'CANCELLED';
  isFirstInQueue: boolean;
  notifiedAt?: string;
}

export interface MembershipProduct {
  id: string;
  name: string;
  description?: string;
  price: number;
  currency: string;
  durationDays: number;
  visitsIncluded?: number;
}

export interface PaymentResult {
  id: string;
  status: 'pending' | 'completed' | 'failed';
  amount: number;
  currency: string;
  paymentUrl?: string;
}

export interface AuthCredentials {
  email: string;
  password: string;
}

export interface AuthResult {
  accessToken: string;
  user: UserProfile;
}

export interface ClientDashboard {
  profile: UserProfile;
  membership: Membership | null;
  visits: Visit[];
  accessCard: AccessCard;
}

export interface TrainerClientSummary {
  id: string;
  externalId?: string;
  firstName: string;
  lastName: string;
  phone?: string;
  dateOfBirth?: string;
  membershipName?: string;
  membershipStatus?: MembershipStatus;
  /** Membership / package end date YYYY-MM-DD from snapshot. */
  membershipValidUntil?: string;
  /** Sum of remaining countable services from snapshot (if known). */
  sessionsRemaining?: number;
  lastVisit?: string;
  /** Club hall visit (not only PT with this trainer). */
  lastHallVisit?: string;
  cancelNoShowCount?: number;
  rosterStatus?: 'CONFIRMED' | 'PENDING' | 'REJECTED';
  /** Private note on TrainerClientLink (add/edit client sheet). */
  rosterNotes?: string;
  hasApp?: boolean;
  clientAccepted?: boolean;
  inRosterSince?: string;
  source?: 'MANUAL' | 'INVITE';
}

/** GET /trainer/clients/lookup */
export interface TrainerClientLookupResult {
  source: 'roster' | 'fitgo' | '1c' | 'none';
  phone: string;
  clientId?: string;
  firstName?: string;
  lastName?: string;
  externalId?: string;
  inRoster: boolean;
  found: boolean;
  pending: boolean;
}

export interface TrainerClientProgress {
  clientId: string;
  weightSeries: Array<{ at: string; weightKg: number }>;
  visitFrequency: Array<{ weekStart: string; count: number }>;
  recentSessions: Array<{
    id: string;
    startAt: string;
    status: string;
    hasWorkoutSheet: boolean;
  }>;
}

export interface TrainerInviteRequest {
  id: string;
  trainerId: string;
  trainerName: string;
  source: 'link' | 'invite';
  highlight: boolean;
}

export interface UserClubMembershipSummary {
  clubId: string;
  clubName: string;
  clubSlug: string;
  externalId?: string;
  joinedAt: string;
  leftAt?: string;
}

export interface AdminDashboardStats {
  activeMemberships: number;
  visitsToday: number;
  revenueToday: number;
  expiringSoon: number;
  bookingsToday: number;
}

/** Renewal funnel stages for MEMBERSHIP_EXPIRING tasks */
export type RenewalStage =
  | 'NEW'
  | 'NO_ANSWER'
  | 'THINKING'
  | 'WILL_RENEW'
  | 'RENEWED'
  | 'LOST';

export const RENEWAL_LOST_REASONS = [
  'price',
  'moving',
  'no_time',
  'health',
  'other_club',
  'dislike',
  'seasonal',
  'other',
] as const;

export type RenewalLostReason = (typeof RENEWAL_LOST_REASONS)[number];

export const RENEWAL_LOST_REASON_LABELS: Record<RenewalLostReason, string> = {
  price: 'Цена',
  moving: 'Переезд',
  no_time: 'Нет времени',
  health: 'Здоровье',
  other_club: 'Другой клуб',
  dislike: 'Не нравится',
  seasonal: 'Сезонно',
  other: 'Другое',
};

export interface AdminDashboardSessionsToday {
  total: number;
  group: number;
  spa: number;
  pt: number;
}

export interface AdminDashboardRevenueToday {
  total: number;
  cash: number;
  card: number;
  other: number;
  currency: string;
  syncedAt?: string;
}

/** Open task queues for the admin dashboard Tasks card. */
export interface AdminDashboardTasks {
  total: number;
  /** Pending session approvals (ГП + SPA + ПТ). */
  bookingControl: number;
  membership: number;
  group: number;
  spa: number;
  pt: number;
  manager: number;
  birthday?: number;
  clientDebt?: number;
  staffDebt?: number;
  installment?: number;
  confirmation?: number;
  /** Clients group: membership + birthday + clientDebt + installment. */
  clients?: number;
  /** Control group: bookingControl + confirmation. */
  control?: number;
}

export interface AdminDashboardCallTodayItem {
  taskId: string;
  clientName: string;
  phone?: string;
  membership: string;
  validUntil: string;
  daysLeft: number;
  stage: RenewalStage;
}

export interface AdminDashboard {
  club: {
    id: string;
    name: string;
    slug: string;
    address?: string;
    currency?: string;
  } | null;
  stats: {
    needsReviewCount: number;
    sessionsToday: AdminDashboardSessionsToday;
    revenueToday: AdminDashboardRevenueToday;
    tasks: AdminDashboardTasks;
    expiringSoon: number;
    pendingCrmCount?: number;
  };
  callToday: AdminDashboardCallTodayItem[];
}

export type PersonalBookingOrigin =
  | 'CLIENT_BOOKED'
  | 'TRAINER_ASSIGNED';

export type GroupBookingOrigin =
  | 'CLIENT_BOOKED'
  | 'STAFF_BOOKED'
  | 'ADMIN_BOOKED';

export type {
  ServiceControlLevel,
  ServicePresenceStatus,
  ServicePerformanceStatus,
  ServiceUsageStatus,
  ServicePaymentStatus,
  ServiceUsageControl,
} from './service-usage';

export {
  isElevatedOrigin,
  controlLevelFromOrigin,
  initialControlFields,
  toUsageControl,
  computeUsageAfterGates,
  originBadgeLabel,
} from './service-usage';

export type {
  TrustBand,
  TrustReasonCode,
  TrustResolution,
} from './trust';

export {
  PRESENCE_VISIT_WINDOW_HOURS,
  GROUP_BASELINE_SOFT_CAP,
  TRUST_REASON_LABELS,
  visitInBookingWindow,
  worstTrustBand,
  isPayrollTrusted,
  computeBookingTrust,
  computeGroupMemberTrust,
  computeGroupSessionTrust,
} from './trust';

export * from './payroll';
export * from './staff-pay';
export * from './admin-sales';
export * from './club-revenue';
export * from './pt-timesheet';
export * from './staff-roster';
export * from './booking-control';
export * from './club-schedule';
export * from './hall-class-snapshot';
export * from './analytics';
export * from './finance-analytics';
export * from './club-home';
export * from './membership-economics-calc';
export * from './pricing-analytics';
export * from './visit-mix';
export * from './membership-included';
export * from './floor-staff-home';
export * from './trainer-session-state';
export * from './trainer-month-analytics';
export * from './discrepancies';
export * from './admin-home-layout';
export * from './admin-task-inbox';
export * from './spa-board-slots';
export * from './spa-waitlist';

import type { SpaWaitlistPreference } from './spa-waitlist';
import type {
  ServiceControlLevel,
  ServicePresenceStatus,
  ServicePerformanceStatus,
  ServiceUsageStatus,
  ServicePaymentStatus,
  ServiceUsageControl,
} from './service-usage';

/** Unified booking origin for client UI badges. */
export type BookingOrigin =
  | PersonalBookingOrigin
  | 'SPECIALIST_ASSIGNED'
  | 'ADMIN_ASSIGNED'
  | GroupBookingOrigin;

export interface Booking {
  id: string;
  sessionId: string;
  title: string;
  type: SessionType;
  trainerName?: string;
  startAt: string;
  endAt: string;
  source?: '1c' | 'fitgo';
  origin?: BookingOrigin;
  lifecycle?: 'UPCOMING' | 'COMPLETED' | 'CANCELLED' | 'AWAITING_CONFIRMATION';
  /** Кто отменил (для SPA / истории) */
  cancelledBy?: SpaCancelledBy;
  cancelledByLabel?: string;
  usage?: ServiceUsageControl;
}

export interface TrainerSummary {
  id: string;
  firstName: string;
  lastName: string;
  hasSchedule: boolean;
  /** Catalog PT session price from trainer pay profile (minor). */
  sessionPriceMinor?: number | null;
  currency?: string;
  bio?: string;
  photoUrl?: string | null;
  photoThumbUrl?: string | null;
}

export interface PersonalTrainingSlot {
  startAt: string;
  endAt: string;
}

export interface PersonalTrainingBookingItem {
  id: string;
  trainerId: string;
  trainerName: string;
  clientId?: string;
  clientName?: string;
  startAt: string;
  endAt: string;
  status: 'CONFIRMED' | 'CANCELLED' | 'COMPLETED';
  origin?: PersonalBookingOrigin;
  clientCompletedAt?: string;
  trainerCompletedAt?: string;
  isComplimentary?: boolean;
  usage?: ServiceUsageControl;
}

export type PersonalSessionStatus =
  | 'SCHEDULED'
  | 'AWAITING_CONFIRMATION'
  | 'COMPLETED'
  | 'CANCELLED';

export interface PersonalTrainingSessionTask {
  id: string;
  title: string;
  sortOrder: number;
  clientConfirmed: boolean;
  trainerConfirmed: boolean;
}

export interface PersonalTrainingSessionGoal {
  id: string;
  title: string;
  notes?: string;
  sortOrder: number;
  clientConfirmed: boolean;
  trainerConfirmed: boolean;
  tasks: PersonalTrainingSessionTask[];
}

export interface PersonalTrainingSessionDetail {
  id: string;
  trainerId: string;
  trainerName: string;
  clientId: string;
  clientName: string;
  startAt: string;
  endAt: string;
  status: PersonalSessionStatus;
  clientCompletedAt?: string;
  trainerCompletedAt?: string;
  canEdit: boolean;
  canComplete: boolean;
  goals: PersonalTrainingSessionGoal[];
  workoutSheet: import('./workout-sheet').WorkoutSheet;
  clientDateOfBirth?: string;
  /** Из анкеты клиента (будет заполняться позже) */
  clientRestingHr?: number;
  /** CLUB → контроль админа; PERSONAL → пакет/долг тренера. */
  ptFlow?: 'CLUB' | 'PERSONAL' | null;
  /** True when trainer_pt_control applies to this booking. */
  ptControlApplies?: boolean;
  approvalPhase?: import('./club-schedule').SessionApprovalPhase;
  linkedDocExternalId?: string;
  ledgerSettledAt?: string;
  paymentStatus?: string | null;
}

export interface TrainerClientSession {
  id: string;
  startAt: string;
  endAt: string;
  status: PersonalSessionStatus;
  awaitingConfirmation: boolean;
  goalsCount: number;
  hasWorkoutSheet: boolean;
  /** Present when status is CANCELLED and a reason was stored. */
  cancelReason?: string;
}

export interface TrainerWorkSlotInput {
  dayOfWeek: number;
  startTime: string;
  endTime: string;
}

export type TrainerCalendarEventKind =
  | 'GROUP'
  | 'PERSONAL'
  | 'SPLIT'
  | 'DUTY'
  | 'OPEN_SLOT'
  | 'DRAFT_SLOT'
  | 'HOLD_SLOT'
  | 'PERSONAL_BLOCK';

export interface TrainerSplitMember {
  clientId: string;
  clientName: string;
}

export type TrainerPtControlStatus =
  | 'PENDING_PERFORMER'
  | 'PENDING_ADMIN'
  | 'APPROVED'
  | 'NO_BASIS'
  | 'LINKED';

export type AvailabilityBlockKind = 'OPEN' | 'HOLD_CLIENT' | 'PERSONAL_BLOCK';

export interface TrainerCalendarEvent {
  id: string;
  kind: TrainerCalendarEventKind;
  title: string;
  startAt: string;
  endAt: string;
  clientId?: string;
  clientName?: string;
  bookingId?: string;
  seriesId?: string;
  origin?: PersonalBookingOrigin;
  /** PERSONAL = «Тренер клуб» ledger; CLUB = staff / 1C control. */
  ptFlow?: 'CLUB' | 'PERSONAL';
  /** Gift / membership complimentary PT. */
  isComplimentary?: boolean;
  /** Linked 1C payment document id when present. */
  linkedDocExternalId?: string | null;
  /** Booking lifecycle status. */
  bookingStatus?: string;
  /** Cancel reason when bookingStatus is CANCELLED. */
  cancelReason?: string;
  /**
   * Personal booking on a day without admin duty and without published
   * open hours — trainer may still add PT anytime.
   */
  outsideShift?: boolean;
  /** PT: CRM link / phone issue on the booking. */
  clientIssue?: import('./pt-timesheet').PtClientIssue;
  /** When trainer_pt_control: control / document status for FitGO PT. */
  ptControlStatus?: TrainerPtControlStatus;
  ptControlLabel?: string;
  bufferBeforeMin?: number;
  bufferAfterMin?: number;
  blockId?: string;
  holdExpiresAt?: string;
  note?: string;
  available?: boolean;
  capacity?: number;
  booked?: number;
  /** GROUP: booking-control key (`1c:…`) when linked to Onex. */
  sessionKey?: string;
  /** SPLIT: journal session id. */
  splitSessionId?: string;
  /** SPLIT: up to two clients on the slot. */
  splitMembers?: TrainerSplitMember[];
}

export interface TrainerAvailabilityBlock {
  id: string;
  startAt: string;
  endAt: string;
  status: 'DRAFT' | 'PUBLISHED';
  kind?: AvailabilityBlockKind;
  holdClientId?: string;
  holdClientName?: string;
  holdExpiresAt?: string;
  note?: string;
}

export interface TrainerSchedulePublicationInfo {
  periodStart: string;
  periodEnd: string;
  publishedAt: string;
}

export interface SchedulePublishSummary {
  periodStart: string;
  periodEnd: string;
  windowCount: number;
  occupiedByClients: number;
  freeForClients: number;
  holdCount: number;
  blockCount: number;
  draftBlockCount: number;
  /** Series slots that would appear on publish (no prior row, incl. cancelled). */
  pendingSeriesSlots?: Array<{ startAt: string; endAt: string }>;
}

export interface PersonalBookingSeriesInput {
  clientId: string;
  dayOfWeek: number;
  startTime: string;
  durationMin?: number;
  fromDate: string;
  toDate?: string;
  occurrences?: number;
  ptFlow?: 'CLUB' | 'PERSONAL';
  isComplimentary?: boolean;
}

export interface PersonalBookingSeriesView {
  id: string;
  clientId: string;
  clientName: string;
  dayOfWeek: number;
  startTime: string;
  durationMin: number;
  fromDate: string;
  toDate?: string;
  occurrences?: number;
  ptFlow?: 'CLUB' | 'PERSONAL';
  isComplimentary: boolean;
  active: boolean;
}

export interface SeriesGenerateResult {
  created: number;
  conflicts: Array<{ date: string; reason: string }>;
}

export interface TrainerCalendarResponse {
  events: TrainerCalendarEvent[];
  availabilityBlocks: TrainerAvailabilityBlock[];
  draftBlockCount: number;
  publishSummary?: SchedulePublishSummary;
  lastPublication?: TrainerSchedulePublicationInfo;
}

export interface NotificationItem {
  id: string;
  type: string;
  title: string;
  body: string;
  read: boolean;
  status: 'PENDING' | 'COMPLETED';
  senderName?: string;
  createdAt: string;
}

export interface ConversationSummary {
  id: string;
  kind: 'ADMIN' | 'TRAINER' | 'TRAINER_ADMIN' | 'STAFF' | 'GROUP';
  title: string;
  subtitle?: string;
  clientId: string;
  trainerId?: string;
  /** GROUP: member user ids */
  memberIds?: string[];
  lastMessage?: string;
  lastMessageAt: string;
  unreadCount: number;
}

export interface CreateGroupConversationInput {
  title: string;
  memberIds: string[];
}

export interface UpdateGroupConversationInput {
  title?: string;
  addMemberIds?: string[];
  removeMemberIds?: string[];
}

export interface ChatStaffRecipient {
  id: string;
  firstName: string;
  lastName: string;
  /** ADMIN | TRAINER | SPECIALIST | MANAGER | SUPER_ADMIN | TECH */
  roleLabel: string;
}

export interface ChatMessageItem {
  id: string;
  body: string;
  senderId: string;
  senderName: string;
  isMine: boolean;
  readAt?: string;
  createdAt: string;
}

export interface GamificationProfile {
  activated: boolean;
  gamificationStartedAt?: string;
  visitStreak: number;
  totalVisits: number;
  badges: Array<{
    id: string;
    slug?: string;
    name: string;
    description: string;
    category?: string;
    tier?: string;
    earnedAt: string;
  }>;
  lockedBadges?: Array<{
    id: string;
    slug: string;
    name: string;
    description: string;
    category?: string;
    tier?: string;
  }>;
  nextBadge?: {
    slug: string;
    name: string;
    description: string;
    current: number;
    target: number;
    progress: number;
    streak: number;
  } | null;
  league?: LeagueGroupView;
  loyalty?: LoyaltyInfo | null;
  decayWarning?: DecayWarning | null;
  rank?: number;
  points: number;
  useRealNameInPublic?: boolean;
  gamificationNickname?: string | null;
}

export interface LeagueGroupView {
  tier: string;
  tierLabel: string;
  weekEnd: string | null;
  members: Array<{
    rank: number;
    userId: string;
    name: string;
    weeklyXp: number;
    isMe: boolean;
    zone: 'promotion' | 'safe' | 'relegation';
  }>;
  myRank: number | null;
  promotionZone: number;
  relegationZone: number;
  weeklyXp: number;
}

export interface LoyaltyInfo {
  status: string;
  currentTier: string;
  peakTier?: string;
  tierLabel: string;
  continuityMonths: number;
  lastVisitAt?: string;
}

export interface DecayWarning {
  dayOfMonth: number;
  daysLeftInMonth: number;
  urgency: 'info' | 'warning' | 'critical';
  message: string;
}

export interface ClientProfile {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  phone?: string | null;
  gender?: string | null;
  dateOfBirth?: string | null;
  profileCompletedAt?: string | null;
  gamificationNickname?: string | null;
  useRealNameInPublic?: boolean;
  gamificationStartedAt?: string | null;
  training?: import('./client-training-profile').ClientTrainingProfile | null;
}

export interface BodyProfileResponse {
  profile: { heightCm?: number | null; targetWeightKg?: number | null };
  logs: Array<{
    id: string;
    recordedAt: string;
    source: string;
    weightKg?: number | null;
    chestCm?: number | null;
    waistCm?: number | null;
    hipsCm?: number | null;
    bicepsCm?: number | null;
    thighCm?: number | null;
    bodyFatPct?: number | null;
    notes?: string | null;
  }>;
}

export type {
  BodyLimitationZone,
  ClientPrimaryGoal,
  ClientTrainingProfile,
  ExperienceLevel,
  HomeEquipmentItem,
  PreferredIntensity,
  PreferredModality,
  PreferredTimeOfDay,
} from './client-training-profile';
export {
  BODY_LIMITATION_LABELS,
  CLIENT_PRIMARY_GOAL_LABELS,
  EXPERIENCE_LEVEL_LABELS,
  GOAL_HORIZON_OPTIONS,
  HOME_EQUIPMENT_LABELS,
  PREFERRED_INTENSITY_LABELS,
  PREFERRED_MODALITY_LABELS,
  PREFERRED_TIME_LABELS,
  emptyTrainingProfile,
  trainingProfileCompleteness,
} from './client-training-profile';

export interface ChallengeView {
  id: string;
  title: string;
  description?: string | null;
  targetVisits: number;
  startDate: string;
  endDate: string;
  progress: number;
  completed: boolean;
}

export interface ReferralInfo {
  code: string;
  link: string;
  referralsCount: number;
  rewardDescription: string;
}

export interface ClubTheme {
  logoUrl?: string;
  primaryColor: string;
  clubName: string;
  address?: string;
  phone?: string;
  website?: string;
  workingHours?: import('./staff-roster').ClubWorkingHours;
}

export interface AtRiskClient {
  id: string;
  userId: string;
  name: string;
  email: string;
  reason: string;
  daysInactive?: number;
  daysUntilExpiry?: number;
  membership?: string;
}

export interface TrainerClientDetail {
  id: string;
  externalId?: string;
  firstName: string;
  lastName: string;
  phone?: string;
  gender?: string | null;
  dateOfBirth?: string | null;
  /** Private note on TrainerClientLink. */
  rosterNotes?: string;
  crmStatus?: ClubCrmLinkStatus | null;
  /** Client has an active FitGO app account (not SHADOW). */
  hasApp?: boolean;
  membershipName?: string;
  membershipStatus?: MembershipStatus;
  membershipValidUntil?: string;
  sessionsRemaining?: number;
  /** ClubMembershipSnapshot.syncedAt — 1C cache, not local ledger. */
  membershipSyncedAt?: string | null;
  /**
   * Client face-account debt to the club from 1C snapshot (major units).
   * null = snapshot/field unknown — do not invent a sum.
   */
  clubDebtAmount?: number | null;
  lastVisit?: string;
  lastHallVisit?: string;
  cancelNoShowCount?: number;
  visitFrequencyPerWeek?: number;
  /** Client self-filled questionnaire (no gamification). */
  questionnaire?: {
    training: import('./client-training-profile').ClientTrainingProfile | null;
    body: {
      heightCm?: number | null;
      targetWeightKg?: number | null;
      latestWeightKg?: number | null;
      latestLoggedAt?: string | null;
    };
  };
  /** «Тренер клуб» personal ledger snapshot (only when trainer has trainerClub). */
  ownLedger?: {
    debtMinor: number;
    /** Per-client one-shot price; null → default from settings. */
    sessionPriceMinor?: number | null;
    defaultSessionPriceMinor?: number | null;
    effectiveSessionPriceMinor?: number | null;
    /** Max of balance/package updatedAt — local FitGO ledger, not 1C sync. */
    localUpdatedAt?: string | null;
    activePackage?: {
      id: string;
      title: string;
      sessionsRemaining: number;
      sessionsTotal: number;
      validUntil?: string | null;
      status: string;
    } | null;
  };
  sessions: TrainerClientSession[];
  goals: Array<{ id: string; title: string; target?: string; progress?: string }>;
  notes: Array<{ id: string; content: string; createdAt: string }>;
  measurements: Array<{ id: string; weight?: number; notes?: string; recordedAt: string }>;
}

export interface WearableSyncResult {
  synced: boolean;
  visitsImported: number;
  lastSyncAt: string;
}

export {
  PERSONAL_TRAINING_GOAL_TEMPLATES,
  type PersonalTrainingGoalTemplate,
} from './personal-training-goals';
export * from './workout-sheet';
export * from './workout-sheet-templates';
export * from './homework-templates';
export * from './block-session';
export * from './trainer-ledger';
export * from './trainer-personal-goals';
export * from './trainer-insights';

export interface StaffMember {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  phone?: string;
  dateOfBirth?: string;
  /** Код сотрудника в 1С. */
  employeeCode?: string;
  /** false — пароль входа ещё не выдан. */
  loginEnabled?: boolean;
  /** Current app login password (SA/manager only; null if never stored). */
  appPassword?: string | null;
  /** Тренер группы «Тренеры ГП». */
  groupPrograms?: boolean;
  /** Тренер группы «Тренеры штат». */
  trainerStaff?: boolean;
  /** Тренер группы «Тренеры клуб». */
  trainerClub?: boolean;
  /** Тренер группы «Реформеры». */
  trainerReformers?: boolean;
  roles: UserRole[];
  isActive: boolean;
  /** When set, employee is archived (hidden from active lists). */
  archivedAt?: string | null;
  /** STAFF (default) or EXTERNAL (сторонние в отчёте ЗП). */
  employmentKind?: 'STAFF' | 'EXTERNAL';
  /** Exclude from payroll motivation / club ЗП report; app access kept. */
  excludeFromPayrollMotivation?: boolean;
  /** Manager may open finance analytics (SA always can; default off). */
  financeAnalyticsEnabled?: boolean;
  createdAt: string;
}

export interface StaffCreateResult {
  user: StaffMember;
  /** Present only when the staff member can log into the app. */
  credentials?: { email: string; password: string };
}

export interface AdminTaskItem {
  id: string;
  title: string;
  description?: string;
  status: AdminTaskStatus;
  dueAt?: string;
  completedAt?: string;
  /** MANUAL | MANAGER | CLIENT_DEBT | STAFF_DEBT | DEBT_OVERDUE | MEMBERSHIP_EXPIRING | INSTALLMENT_PAYMENT | BIRTHDAY | BOOKING_CONFIRM | TRAINING_SALE_NO_PERFORMER */
  source?: string;
  /** Display filter */
  topic?:
    | 'staff_debt'
    | 'client_debt'
    | 'membership'
    | 'installment'
    | 'manager'
    | 'birthday'
    | 'confirmation'
    | 'pt_sale_check'
    | 'other';
  assignee?: { id: string; firstName: string; lastName: string };
  createdBy?: { id: string; firstName: string; lastName: string };
  createdAt: string;
  groupId?: string;
  completionMode?: 'SHARED' | 'INDIVIDUAL';
  groupProgress?: { done: number; total: number; assignees: string[] };
  /** Renewal funnel fields (MEMBERSHIP_EXPIRING) */
  stage?: RenewalStage;
  nextActionAt?: string;
  attempts?: number;
  lostReason?: string;
  doNotCall?: boolean;
  clientExternalId?: string;
  phone?: string;
  /** BIRTHDAY call script — given name from 1C / title fallback on UI */
  firstName?: string;
  /** BIRTHDAY call script — patronymic when 1C published middleName */
  middleName?: string;
  membershipName?: string;
  validUntil?: string;
  daysLeft?: number;
  docId?: string;
  /** membership | package */
  kind?: string;
  /** Duration in days — ≤31 → short window (7d) */
  termDays?: number;
  /** Aggregated debtor fields */
  debtTotal?: number;
  debtCount?: number;
  oldestSoldAt?: string;
  debtAgeDays?: number;
  sellers?: string[];
  /** Installment payment fields */
  installmentPaymentN?: number;
  installmentPaymentTotal?: number;
  planAmount?: number;
  planDate?: string;
  overdueDays?: number;
  templateName?: string;
  saleNumber?: string;
  /** BOOKING_CONFIRM → booking-control deep link */
  sessionKey?: string;
  /** BOOKING_CONFIRM aggregated clients (reformer / multi) */
  confirmClients?: AdminConfirmClient[];
  roomTitle?: string;
  /** SPA specialist / reformer trainer FIO on confirm tasks. */
  performerName?: string;
  /** How many times returned for rework by manager. */
  reworkCount?: number;
  /** True while manager rework blocks scheduler auto-close. */
  suppressAutoClose?: boolean;
  /** Latest REWORK event comment (manager). */
  reworkComment?: string;
  /** ISO time of latest REWORK event. */
  reworkAt?: string;
  /** Phase 2: priority / outcome / checklist / blocked. */
  priority?: AdminTaskPriority | string;
  outcome?: string;
  checklist?: string[];
  blockedReason?: string;
}

/** Lane for manager control inbox. */
export type AdminTaskLane =
  | 'attention'
  | 'pool'
  | 'assigned'
  | 'waiting'
  | 'done_today';

export type AdminTaskEventKind =
  | 'STATUS'
  | 'COMMENT'
  | 'CLAIM'
  | 'ASSIGN'
  | 'REWORK'
  | 'OUTCOME'
  | 'SNOOZE'
  | 'CANCEL'
  | 'BLOCK';

export type AdminTaskAssignMode = 'POOL' | 'USERS' | 'ON_SHIFT';

export type AdminTaskDuePolicy =
  | 'END_OF_DAY'
  | 'HOURS_BEFORE_EVENT'
  | 'HOURS_AFTER_CREATE';

/** Recurrence for AdminTaskTemplate. */
export type AdminTaskRecurrence =
  | 'NONE'
  | 'DAILY'
  | 'WEEKDAYS'
  | 'WEEKLY'
  | 'MONTHLY';

/** Catalog sources that have a settings row. */
export type AdminTaskRuleSource =
  | 'CLIENT_DEBT'
  | 'STAFF_DEBT'
  | 'MEMBERSHIP_EXPIRING'
  | 'INSTALLMENT_PAYMENT'
  | 'BIRTHDAY'
  | 'BOOKING_CONFIRM'
  | 'TRAINING_SALE_NO_PERFORMER';

export interface AdminTaskRuleItem {
  source: AdminTaskRuleSource;
  label: string;
  enabled: boolean;
  assignMode: AdminTaskAssignMode;
  assigneeIds: string[];
  duePolicy: AdminTaskDuePolicy;
  dueHours?: number | null;
  params: Record<string, unknown>;
}

export interface AdminTaskTemplateItem {
  id: string;
  clubId: string;
  title: string;
  description?: string;
  priority: AdminTaskPriority;
  checklist?: string[];
  assignMode: AdminTaskAssignMode;
  assigneeIds: string[];
  recurrence: AdminTaskRecurrence;
  /** Hour of day (0–23) when recurring tasks are generated. */
  generateHour?: number | null;
  /** Weekday 0–6 for WEEKLY; day of month 1–28 for MONTHLY. */
  recurrenceDay?: number | null;
  enabled: boolean;
  lastGeneratedAt?: string;
  createdAt: string;
}

export interface CreateAdminTaskTemplateBody {
  title: string;
  description?: string;
  priority?: AdminTaskPriority;
  checklist?: string[];
  assignMode?: AdminTaskAssignMode;
  assigneeIds?: string[];
  recurrence?: AdminTaskRecurrence;
  generateHour?: number | null;
  recurrenceDay?: number | null;
  enabled?: boolean;
}

export interface ReworkAdminTaskBody {
  comment: string;
  /** Assign to one admin; omit with pool=true for department queue. */
  assigneeId?: string;
  pool?: boolean;
  dueAt?: string;
}

/** Client row inside a BOOKING_CONFIRM checklist task. */
export interface AdminConfirmClient {
  externalId: string;
  clientName: string;
  phone?: string;
  confirmed: boolean;
  confirmedAt?: string;
  /** Persistent SPA/client note (do-not-call, …). */
  clientNote?: string;
  /** Visit note — SPA confirmation only. */
  visitNote?: string;
}

export interface AdminDebtLine {
  id: string;
  soldAt: string;
  productName: string;
  amount: number;
  employeeName?: string;
  employeeExternalId?: string;
  externalSaleId: string;
}

export interface AdminTaskEventItem {
  id: string;
  kind?: AdminTaskEventKind;
  stage?: string;
  comment?: string;
  actorName?: string;
  createdAt: string;
}

export interface AdminRenewalTaskDetail extends AdminTaskItem {
  events: AdminTaskEventItem[];
}

export interface AdminRenewalActionBody {
  stage: RenewalStage;
  comment?: string;
  nextActionAt?: string;
  lostReason?: RenewalLostReason | string;
  doNotCall?: boolean;
}

export interface AdminRenewalCounters {
  callToday: number;
  inProgress: number;
  renewed: number;
  lost: number;
}

export interface GrowthInsight {
  severity: 'info' | 'warning' | 'critical';
  title: string;
  body: string;
  action?: string;
}

export interface SuperAdminAnalytics {
  periodDays: number;
  kpis: {
    visits: number;
    visitsPrev: number;
    activeMemberships: number;
    expiringSoon: number;
    revenue: number;
    revenuePrev: number;
    personalSessionsCompleted: number;
    adminTasksDoneRate: number;
  };
  trainerRankings: Array<{
    trainerId: string;
    name: string;
    score: number;
    completedPt: number;
    activeClients: number;
  }>;
  groupDirectionLoad: Array<{
    title: string;
    bookings: number;
    loadPercent: number;
  }>;
  insights: GrowthInsight[];
  integrationHealth?: {
    provider: string;
    clubExternalId: string | null;
    ok: boolean;
  };
}

export interface StaffAuditLogItem {
  id: string;
  action: string;
  targetId?: string;
  actorName: string;
  meta?: Record<string, unknown>;
  createdAt: string;
}

export interface AppUsageStaffRow {
  userId: string;
  name: string;
  role: string;
  loginEnabled: boolean;
  lastLoginAt: string | null;
  lastSeenAt: string | null;
  activeMinutes: number;
  online: boolean;
}

export interface AppUsageReport {
  days: 7 | 30;
  asOf: string;
  staffSummary: {
    onlineNow: number;
    activeToday: number;
    silent7d: number;
    total: number;
  };
  clients: {
    activeAccounts: number;
    shadowAccounts: number;
    withPush: number;
  };
  staff: AppUsageStaffRow[];
}

export const ADMIN_PERMISSION_LABELS: Record<AdminPermission, string> = {
  [AdminPermission.DASHBOARD_VIEW]: 'Дашборд',
  [AdminPermission.CLIENTS_VIEW]: 'Клиенты',
  [AdminPermission.CLIENTS_MESSAGE]: 'Сообщения клиентам',
  [AdminPermission.AT_RISK_VIEW]: 'Клиенты в зоне риска',
  [AdminPermission.FUNNEL_VIEW]: 'Воронка',
  [AdminPermission.REPORTS_VIEW]: 'Просмотр отчётов',
  [AdminPermission.REPORTS_EDIT]: 'Ввод отчётов',
  [AdminPermission.SETTINGS_BRANDING]: 'Брендинг клуба',
  [AdminPermission.NOTIFICATIONS_SEND]: 'Рассылки',
};

export const ADMIN_PERMISSION_PRESETS: Record<
  string,
  { label: string; permissions: AdminPermission[] }
> = {
  reception: {
    label: 'Рецепция',
    permissions: [
      AdminPermission.DASHBOARD_VIEW,
      AdminPermission.CLIENTS_VIEW,
      AdminPermission.CLIENTS_MESSAGE,
      AdminPermission.AT_RISK_VIEW,
      AdminPermission.NOTIFICATIONS_SEND,
    ],
  },
  marketing: {
    label: 'Маркетинг',
    permissions: [
      AdminPermission.DASHBOARD_VIEW,
      AdminPermission.FUNNEL_VIEW,
      AdminPermission.AT_RISK_VIEW,
      AdminPermission.NOTIFICATIONS_SEND,
    ],
  },
  floor: {
    label: 'Директор зала',
    permissions: [
      AdminPermission.DASHBOARD_VIEW,
      AdminPermission.CLIENTS_VIEW,
      AdminPermission.AT_RISK_VIEW,
      AdminPermission.REPORTS_VIEW,
      AdminPermission.REPORTS_EDIT,
    ],
  },
};

// ─── Spa booking ─────────────────────────────────────────────────────────────

export type SpaServiceKind = 'MASSAGE' | 'BODY_COMPOSITION' | 'WRAP';

export type SpaPaymentType = 'QUOTA' | 'PAID';

export type SpaBookingOrigin =
  | 'CLIENT_BOOKED'
  | 'SPECIALIST_ASSIGNED'
  | 'ADMIN_ASSIGNED';

export type SpaBookingStatus = 'PENDING_1C' | 'CONFIRMED' | 'CANCELLED' | 'COMPLETED' | 'FAILED';

export type SpaWaitlistStatus = 'WAITING' | 'FULFILLED' | 'CANCELLED' | 'EXPIRED';

export type SpaCancelledBy = 'CLIENT' | 'SPECIALIST' | 'ADMIN' | 'CRM_ADMIN';

export interface SpaService {
  id: string;
  clubId: string;
  name: string;
  kind: SpaServiceKind;
  durationMin: number;
  bufferMin: number;
  priceMinor: number;
  priceFromOneCMinor?: number;
  priceOverrideMinor?: number;
  bookable?: boolean;
  currency: string;
  active: boolean;
}

export interface SpaServiceEligibility {
  service: SpaService;
  /** Can book via membership quota */
  quotaAvailable: boolean;
  /** Remaining quota for matched membership service name (if any) */
  quotaRemaining?: number;
  membershipServiceName?: string;
  /** Package document id to debit (from GET /packages). */
  membershipPackageId?: string;
  /** Package display name for UI («из VIP»). */
  packageName?: string;
  /** Can book as paid */
  paidAvailable: boolean;
}

export interface SpaQuotaRule {
  id: string;
  clubId: string;
  /** Exact name of membership.services[] entry from 1C */
  membershipServiceName: string;
  allowedServiceIds: string[];
  allowedSpecialistIds: string[];
}

export interface SpaSpecialistSummary {
  id: string;
  firstName: string;
  lastName: string;
  hasSchedule: boolean;
  serviceIds: string[];
}

/** Shared SPA schedule board (specialist + admin). */
export interface SpaBoardStaff {
  id: string;
  firstName: string;
  lastName: string;
}

export interface SpaBoardHourBlock {
  id: string;
  specialistId: string;
  startAt: string;
  endAt: string;
  status: 'PUBLISHED' | 'DRAFT';
}

export type SpaOneCLinkStatus = 'NOT_LINKED' | 'LINKED';

/** Suggestion from a specialist's own past SPA bookings (no club-wide list). */
export interface SpaSpecialistClientSuggestion {
  label: string;
  clientId?: string;
  clientExternalId?: string;
  guestPhone?: string;
  visitCount: number;
  lastVisitAt: string;
}

/** Result of linking phone/client on one booking and optionally siblings. */
export interface SpaClientLinkCascadeResult {
  applied: Array<{ id: string; startAt: string }>;
  candidates: Array<{ id: string; startAt: string }>;
  autoApplied: boolean;
}

export interface SpaBoardBooking {
  id: string;
  specialistId: string;
  startAt: string;
  endAt: string;
  /** True when viewer must not see client/service details. */
  busy: boolean;
  clientId?: string;
  clientName?: string;
  guestName?: string;
  guestPhone?: string;
  serviceId?: string;
  serviceName?: string;
  /** Booking price (null/0 for membership quota write-offs). */
  priceMinor?: number | null;
  /** 1C membership pack line («Массаж классический общий»), when paymentType=QUOTA. */
  membershipServiceName?: string;
  status?: SpaBookingStatus;
  paymentType?: SpaPaymentType;
  /** CRM counterparty link at booking time. */
  oneCLinkStatus?: SpaOneCLinkStatus;
  /** Admin confirmed payment without a 1C document. */
  manualPaymentConfirmed?: boolean;
  approvalPhase?: import('./club-schedule').SessionApprovalPhase;
  approvalLabel?: string;
  /**
   * Alive document in 1C (posted / found). Delete forbidden; only time/date editable.
   * False when never posted, cancelled in 1C, or document deleted from 1C.
   */
  crmLocked?: boolean;
  /** Had a CRM write-off / sale link at some point (may be unlocked after 1C delete). */
  consumedInCrm?: boolean;
  /** Persistent note for this client (all their SPA bookings). */
  clientNote?: string;
  /** Note for this visit only. */
  visitNote?: string;
}

/** Persistent SPA client note (club-scoped). */
export interface SpaClientNotePayload {
  text: string;
  identityKey?: string;
}

export interface SpaBoardResponse {
  staff: SpaBoardStaff[];
  hours: SpaBoardHourBlock[];
  bookings: SpaBoardBooking[];
}

export interface SpaBookingSlot {
  startAt: string;
  endAt: string;
}

export interface SpaBooking {
  id: string;
  clubId: string;
  specialistId: string;
  specialistName: string;
  clientId: string;
  clientName: string;
  serviceId: string;
  serviceName: string;
  startAt: string;
  endAt: string;
  status: SpaBookingStatus;
  origin: SpaBookingOrigin;
  paymentType: SpaPaymentType;
  priceMinor?: number;
  membershipServiceName?: string;
  consumedInCrmAt?: string;
  cancelledBy?: SpaCancelledBy;
  cancelledAt?: string;
  usage?: ServiceUsageControl;
  specialistCompletedAt?: string;
  paidAt?: string;
}

export interface SpaWaitlistEntry {
  id: string;
  clubId: string;
  specialistId: string;
  specialistName: string;
  serviceId: string;
  serviceName: string;
  clientId?: string;
  clientName: string;
  guestPhone?: string;
  desiredStartAt: string;
  desiredEndAt: string;
  preference: SpaWaitlistPreference;
  /** YYYY-MM-DD when preference is WINDOW. */
  windowStart?: string;
  /** YYYY-MM-DD when preference is WINDOW. */
  windowEnd?: string;
  /** Minutes from midnight; null/omit = whole day. */
  timeFromMin?: number;
  timeToMin?: number;
  /** Bitmask Mon=1 … Sun=64; default all days when WINDOW. */
  weekdays?: number;
  note?: string;
  status: SpaWaitlistStatus;
  createdAt: string;
}

export interface SpaBulkBookingItem {
  startAt: string;
  serviceId?: string;
  overlapConfirmed?: boolean;
}

export interface SpaBulkBookingResult {
  created: SpaBooking[];
  skipped: Array<{ date: string; reason: string }>;
}

/** Specialist-rendered service from 1C (period report: sales + sessions). */
export interface SpecialistServiceDebt {
  externalId: string;
  clientName: string;
  serviceName: string;
  occurredAt: string;
  amount: number;
  /** Sale line qty when present (>1 = multi-visit pack). */
  quantity?: number;
  currency: string;
  employeeCode: string;
  employeeName: string;
  docRef: string;
  /** DEBT = unpaid at reception; PAID = settled in 1C. */
  paymentStatus: 'DEBT' | 'PAID';
  bookingRef?: string;
}

/** Elevated / review-queue row for super-admin. */
export interface ServiceUsageReviewItem {
  id: string;
  kind: 'SPA' | 'PT' | 'GROUP';
  title: string;
  clientId: string;
  clientName: string;
  performerName: string;
  bookedByName?: string;
  startAt: string;
  endAt: string;
  origin: string;
  controlLevel: ServiceControlLevel;
  presenceStatus: ServicePresenceStatus;
  performanceStatus: ServicePerformanceStatus;
  usageStatus: ServiceUsageStatus;
  paymentStatus: ServicePaymentStatus;
  reviewFlag: boolean;
  eligibleForMotivation: boolean;
  isComplimentary?: boolean;
}

export interface ConsumeMembershipServiceRequest {
  serviceName?: string;
  serviceId?: string;
  bookingRef: string;
  occurredAt: string;
  durationMin?: number;
}

export interface SellSpaServiceRequest {
  serviceName: string;
  serviceId?: string;
  bookingRef: string;
  occurredAt: string;
  priceMinor: number;
  currency?: string;
  durationMin?: number;
}

export type SpecialistCalendarEventKind =
  | 'SPA'
  | 'OPEN_SLOT'
  | 'DRAFT_SLOT';

export interface SpecialistCalendarEvent {
  id: string;
  kind: SpecialistCalendarEventKind;
  title: string;
  startAt: string;
  endAt: string;
  clientId?: string;
  clientName?: string;
  bookingId?: string;
  serviceId?: string;
  serviceName?: string;
  origin?: SpaBookingOrigin;
  paymentType?: SpaPaymentType;
  available?: boolean;
}

export interface SpecialistWorkSlotInput {
  dayOfWeek: number;
  startTime: string;
  endTime: string;
}

export interface SpecialistAvailabilityBlock {
  id: string;
  startAt: string;
  endAt: string;
  status: 'DRAFT' | 'PUBLISHED';
}

export interface SpecialistSchedulePublicationInfo {
  periodStart: string;
  periodEnd: string;
  publishedAt: string;
}

export interface SpecialistCalendarResponse {
  events: SpecialistCalendarEvent[];
  availabilityBlocks: SpecialistAvailabilityBlock[];
  draftBlockCount: number;
  lastPublication?: SpecialistSchedulePublicationInfo;
}
