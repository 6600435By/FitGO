'use client';

import type {
  CreateFinanceExpenseDto,
  FinanceAnalyticsReport,
  FinanceExpenseCode,
  FinanceExpenseEntryDto,
} from '@fitgo/shared-types';
import { FINANCE_EXPENSE_CATEGORIES } from '@fitgo/shared-types';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { MetricCard } from './metric-card';

function money(minor: number, currency: string) {
  return `${(minor / 100).toLocaleString('ru-RU', {
    maximumFractionDigits: 2,
    minimumFractionDigits: 0,
  })}\u00a0${currency}`;
}

function pct(n: number | null | undefined) {
  if (n == null) return '—';
  const sign = n > 0 ? '+' : '';
  return `${sign}${n}%`;
}

function deltaClass(n: number | null | undefined) {
  if (n == null || n === 0) return 'text-slate-500';
  return n > 0 ? 'text-emerald-400' : 'text-rose-400';
}

export function FinanceAnalyticsPanel({
  report,
  showPay,
  isSuperAdmin,
  busy,
  onAddExpense,
  onDeleteExpense,
  onAddCategory,
  onSaveSettings,
}: {
  report: FinanceAnalyticsReport;
  showPay: boolean;
  isSuperAdmin: boolean;
  busy?: boolean;
  onAddExpense: (body: CreateFinanceExpenseDto) => Promise<void>;
  onDeleteExpense: (id: string) => Promise<void>;
  onAddCategory: (name: string) => Promise<void>;
  onSaveSettings: (body: {
    usnRatePct?: number;
    fotShareWarnPct?: number;
    fotShareCriticalPct?: number;
  }) => Promise<void>;
}) {
  const { currency, waterfall: w } = report;
  const [entryDate, setEntryDate] = useState(report.to);
  const [amount, setAmount] = useState('');
  const [code, setCode] = useState<string>('rent');
  const [note, setNote] = useState('');
  const [isCash, setIsCash] = useState(false);
  const [customName, setCustomName] = useState('');
  const [formError, setFormError] = useState('');
  const [usnRate, setUsnRate] = useState(String(report.settings.usnRatePct));
  const [fotWarn, setFotWarn] = useState(
    String(report.settings.fotShareWarnPct),
  );
  const [fotCrit, setFotCrit] = useState(
    String(report.settings.fotShareCriticalPct),
  );

  const categoryOptions = useMemo(() => {
    const system = FINANCE_EXPENSE_CATEGORIES.map((c) => ({
      value: c.code,
      label: `${c.label}${c.bucket === 'below_result' ? ' (не в прибыли)' : ''}${
        c.reimbursable ? ' · возмещаемая' : ''
      }`,
    }));
    const custom = report.customCategories.map((c) => ({
      value: `custom:${c.id}`,
      label: `${c.name} (своя)`,
    }));
    return [...system, ...custom];
  }, [report.customCategories]);

  const submitExpense = async () => {
    setFormError('');
    const major = Number(String(amount).replace(',', '.'));
    if (!Number.isFinite(major) || major < 0) {
      setFormError('Укажите сумму');
      return;
    }
    const amountMinor = Math.round(major * 100);
    const body: CreateFinanceExpenseDto = {
      entryDate,
      amountMinor,
      note: note.trim() || undefined,
      isCash,
    };
    if (code.startsWith('custom:')) {
      body.customCategoryId = code.slice('custom:'.length);
    } else {
      body.code = code as FinanceExpenseCode;
    }
    try {
      await onAddExpense(body);
      setAmount('');
      setNote('');
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Ошибка');
    }
  };

  return (
    <div className="space-y-6">
      {report.insights.length > 0 && (
        <section className="space-y-2">
          <h3 className="text-sm font-medium text-slate-300">Сигналы</h3>
          <div className="grid gap-2 sm:grid-cols-2">
            {report.insights.map((ins, i) => (
              <div
                key={`${ins.title}-${i}`}
                className={`card p-3 text-sm ${
                  ins.severity === 'critical'
                    ? 'border-rose-700/60'
                    : ins.severity === 'warning'
                      ? 'border-amber-700/50'
                      : ins.severity === 'success'
                        ? 'border-emerald-700/50'
                        : 'border-slate-700'
                }`}
              >
                <p className="font-medium text-white">{ins.title}</p>
                <p className="mt-1 text-slate-400">{ins.body}</p>
                {ins.action ? (
                  <p className="mt-1 text-xs text-fitgo-400">{ins.action}</p>
                ) : null}
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="space-y-2">
        <h3 className="text-sm font-medium text-slate-300">Вердикт</h3>
        <p className="text-xs text-slate-500">
          Результат = кассовая выручка − ФОТ − статьи клуба − УСН{' '}
          {report.settings.usnRatePct}% (оценка). Не бухгалтерская прибыль.
        </p>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <MetricCard
            label="Выручка"
            metric={report.revenue}
            currency={currency}
          />
          <MetricCard
            label="Возвраты"
            metric={report.refunds}
            currency={currency}
          />
          <MetricCard
            label="Открытый долг"
            metric={report.debtOutstanding}
            currency={currency}
          />
          {showPay && report.fot ? (
            <MetricCard
              label="ФОТ начислено"
              metric={report.fot}
              currency={currency}
            />
          ) : (
            <div className="card p-4">
              <p className="stat-label">ФОТ</p>
              <p className="mt-2 text-sm text-slate-400">
                Включите «Показать ЗП», чтобы видеть ФОТ и полный результат
              </p>
            </div>
          )}
        </div>
        {showPay ? (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {report.fotShareOfRevenuePct ? (
              <MetricCard
                label="Доля ФОТ"
                metric={{
                  ...report.fotShareOfRevenuePct,
                  hint: report.settingsAreDefault
                    ? `Ориентир ${report.settings.fotShareWarnPct}/${report.settings.fotShareCriticalPct}%`
                    : report.fotShareOfRevenuePct.hint,
                }}
                currency={currency}
              />
            ) : null}
            <MetricCard
              label="После ФОТ"
              metric={{
                value: w.afterFotMinor,
                compareValue: report.compareWaterfall?.afterFotMinor ?? null,
                deltaPct: report.compareWaterfall
                  ? Math.round(
                      ((w.afterFotMinor -
                        report.compareWaterfall.afterFotMinor) /
                        Math.max(
                          1,
                          Math.abs(report.compareWaterfall.afterFotMinor),
                        )) *
                        1000,
                    ) / 10
                  : null,
                unit: 'money',
              }}
              currency={currency}
            />
            <MetricCard
              label="Результат после затрат и УСН"
              metric={{
                value: w.resultMinor,
                compareValue: report.compareWaterfall?.resultMinor ?? null,
                deltaPct: report.compareWaterfall
                  ? Math.round(
                      ((w.resultMinor - report.compareWaterfall.resultMinor) /
                        Math.max(
                          1,
                          Math.abs(report.compareWaterfall.resultMinor),
                        )) *
                        1000,
                    ) / 10
                  : null,
                unit: 'money',
              }}
              currency={currency}
            />
          </div>
        ) : null}
        {showPay ? (
          <div className="card space-y-2 p-4 text-sm">
            <p className="text-slate-300">Водопад</p>
            <ul className="space-y-1 text-slate-400">
              <li>Выручка: {money(w.revenueMinor, currency)}</li>
              <li>− ФОТ: {money(w.fotMinor, currency)}</li>
              <li>− Статьи клуба: {money(w.clubExpensesMinor, currency)}</li>
              <li>
                − УСН {report.settings.usnRatePct}% (оценка):{' '}
                {money(w.usnMinor, currency)}
              </li>
              <li className="font-medium text-white">
                = Результат: {money(w.resultMinor, currency)}
              </li>
              {w.reimbursableMinor > 0 ? (
                <li className="text-xs text-amber-300/90">
                  из статей возмещаемые (пособия):{' '}
                  {money(w.reimbursableMinor, currency)}
                </li>
              ) : null}
              {w.belowResultMinor > 0 ? (
                <li className="text-xs text-slate-500">
                  Ниже результата (дивиденды и т.п.):{' '}
                  {money(w.belowResultMinor, currency)} — не в прибыли клуба
                </li>
              ) : null}
            </ul>
            {report.fotPaidMinor ? (
              <p className="text-xs text-slate-500">
                Выплачено сотрудникам (карта+нал, по дате выплаты):{' '}
                {money(report.fotPaidMinor.value, currency)}
                {report.fotPaidMinor.deltaPct != null ? (
                  <span className={deltaClass(report.fotPaidMinor.deltaPct)}>
                    {' '}
                    ({pct(report.fotPaidMinor.deltaPct)})
                  </span>
                ) : null}
              </p>
            ) : null}
            <div className="flex flex-wrap gap-3 pt-1 text-xs">
              <Link href="/super-admin/sales" className="text-fitgo-400">
                Продажи →
              </Link>
              <Link href="/super-admin/payroll" className="text-fitgo-400">
                ЗП →
              </Link>
            </div>
          </div>
        ) : (
          <div className="card p-4 text-sm text-slate-400">
            Структура выручки и статьи ниже доступны без ЗП. Полный результат
            (выручка − ФОТ − статьи − УСН) — после «Показать ЗП».
            <div className="mt-2 flex flex-wrap gap-3 text-xs">
              <Link href="/super-admin/sales" className="text-fitgo-400">
                Продажи →
              </Link>
              <Link href="/super-admin/payroll" className="text-fitgo-400">
                ЗП →
              </Link>
            </div>
          </div>
        )}
      </section>

      <section className="space-y-2">
        <h3 className="text-sm font-medium text-slate-300">Структура выручки</h3>
        <div className="card overflow-x-auto p-0">
          <table className="w-full min-w-[480px] text-left text-sm">
            <thead className="border-b border-slate-800 text-xs text-slate-500">
              <tr>
                <th className="px-3 py-2 font-medium">Сегмент</th>
                <th className="px-3 py-2 font-medium">Сумма</th>
                <th className="px-3 py-2 font-medium">Доля</th>
                <th className="px-3 py-2 font-medium">Δ</th>
              </tr>
            </thead>
            <tbody>
              {report.bySegment.map((s) => (
                <tr key={s.key} className="border-b border-slate-800/60">
                  <td className="px-3 py-2 text-slate-200">{s.label}</td>
                  <td className="px-3 py-2">{money(s.amountMinor, currency)}</td>
                  <td className="px-3 py-2 text-slate-400">
                    {(s.share * 100).toFixed(1)}%
                  </td>
                  <td className={`px-3 py-2 ${deltaClass(s.deltaPct)}`}>
                    {pct(s.deltaPct)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {report.segmentGapMinor !== 0 ? (
          <p className="text-xs text-amber-300/80">
            Разрыв классификации: {money(report.segmentGapMinor, currency)}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-3 text-xs text-slate-500">
          <span>Нал {money(report.byPayment.cashMinor, currency)}</span>
          <span>Карта {money(report.byPayment.cardMinor, currency)}</span>
          <span>Корпо {money(report.byPayment.corpoMinor, currency)}</span>
          <span>Прочие {money(report.byPayment.otherMinor, currency)}</span>
          <span>
            Возвраты {money(report.refunds.value, currency)}
            {report.refunds.deltaPct != null ? (
              <span className={deltaClass(report.refunds.deltaPct)}>
                {' '}
                ({pct(report.refunds.deltaPct)})
              </span>
            ) : null}
          </span>
        </div>
      </section>

      {showPay && report.fotComposition ? (
        <section className="space-y-2">
          <h3 className="text-sm font-medium text-slate-300">Структура ФОТ</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="card overflow-x-auto p-0">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-800 text-xs text-slate-500">
                  <tr>
                    <th className="px-3 py-2">Отдел</th>
                    <th className="px-3 py-2">Сумма</th>
                  </tr>
                </thead>
                <tbody>
                  {report.fotSections.map((s) => (
                    <tr key={s.id} className="border-b border-slate-800/60">
                      <td className="px-3 py-2">{s.label}</td>
                      <td className="px-3 py-2">
                        {money(s.totalEarnedMinor, currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="card space-y-2 p-4 text-sm text-slate-400">
              <p>
                Оклад:{' '}
                {money(report.fotComposition.baseSalaryMinor, currency)}
              </p>
              <p>
                Мотивация:{' '}
                {money(report.fotComposition.motivationMinor, currency)}
              </p>
              <p>
                Премии: {money(report.fotComposition.bonusMinor, currency)}
              </p>
              <p>
                Штрафы: {money(report.fotComposition.fineMinor, currency)}
              </p>
              {report.fotTracks.length > 0 ? (
                <div className="border-t border-slate-800 pt-2">
                  <p className="mb-1 text-slate-300">Треки тренеров</p>
                  {report.fotTracks.map((t) => (
                    <p key={t.track}>
                      {t.label}: {money(t.totalEarnedMinor, currency)}
                    </p>
                  ))}
                </div>
              ) : null}
            </div>
          </div>
        </section>
      ) : null}

      <section className="space-y-2">
        <h3 className="text-sm font-medium text-slate-300">Статьи затрат</h3>
        <ExpenseTable
          title="В прибыли клуба"
          rows={report.expensesClub}
          currency={currency}
        />
        <ExpenseTable
          title="Ниже результата"
          rows={report.expensesBelow}
          currency={currency}
        />

        <div className="card space-y-3 p-4">
          <p className="text-sm font-medium text-white">Добавить сумму</p>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <label className="text-xs text-slate-400">
              Дата
              <input
                className="input mt-1 w-full"
                type="date"
                value={entryDate}
                onChange={(e) => setEntryDate(e.target.value)}
              />
            </label>
            <label className="text-xs text-slate-400">
              Статья
              <select
                className="input mt-1 w-full"
                value={code}
                onChange={(e) => setCode(e.target.value)}
              >
                {categoryOptions.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs text-slate-400">
              Сумма, {currency}
              <input
                className="input mt-1 w-full"
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="0"
              />
            </label>
            <label className="text-xs text-slate-400">
              Комментарий
              <input
                className="input mt-1 w-full"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </label>
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-400">
            <input
              type="checkbox"
              checked={isCash}
              onChange={(e) => setIsCash(e.target.checked)}
            />
            Нал (не из банка)
          </label>
          {formError ? (
            <p className="text-xs text-rose-400">{formError}</p>
          ) : null}
          <button
            type="button"
            className="btn-primary"
            disabled={busy}
            onClick={() => void submitExpense()}
          >
            Сохранить
          </button>

          <div className="border-t border-slate-800 pt-3">
            <p className="mb-2 text-xs text-slate-400">Своя статья</p>
            <div className="flex flex-wrap gap-2">
              <input
                className="input"
                value={customName}
                onChange={(e) => setCustomName(e.target.value)}
                placeholder="Название"
              />
              <button
                type="button"
                className="btn-secondary"
                disabled={busy || !customName.trim()}
                onClick={async () => {
                  await onAddCategory(customName.trim());
                  setCustomName('');
                }}
              >
                Добавить статью
              </button>
            </div>
          </div>
        </div>

        {report.expenseEntries.length > 0 ? (
          <div className="card overflow-x-auto p-0">
            <table className="w-full min-w-[560px] text-left text-sm">
              <thead className="border-b border-slate-800 text-xs text-slate-500">
                <tr>
                  <th className="px-3 py-2">Дата</th>
                  <th className="px-3 py-2">Статья</th>
                  <th className="px-3 py-2">Сумма</th>
                  <th className="px-3 py-2"> </th>
                </tr>
              </thead>
              <tbody>
                {report.expenseEntries.map((e) => (
                  <ExpenseRow
                    key={e.id}
                    entry={e}
                    currency={currency}
                    busy={busy}
                    onDelete={onDeleteExpense}
                  />
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-xs text-slate-500">
            Строк за период нет — пустые статьи в таблице выше показывают 0.
          </p>
        )}
      </section>

      <section className="space-y-2">
        <h3 className="text-sm font-medium text-slate-300">Направления</h3>
        <p className="text-xs text-slate-500">
          Управленческий срез, не бухгалтерия. Магазин — только выручка.
        </p>
        <div className="card overflow-x-auto p-0">
          <table className="w-full min-w-[480px] text-left text-sm">
            <thead className="border-b border-slate-800 text-xs text-slate-500">
              <tr>
                <th className="px-3 py-2">Направление</th>
                <th className="px-3 py-2">Выручка</th>
                <th className="px-3 py-2">Затраты</th>
                <th className="px-3 py-2">Результат</th>
              </tr>
            </thead>
            <tbody>
              {report.directions.map((d) => (
                <tr key={d.key} className="border-b border-slate-800/60">
                  <td className="px-3 py-2">
                    <span className="text-slate-200">{d.label}</span>
                    {d.hint ? (
                      <span className="mt-0.5 block text-[11px] text-slate-500">
                        {d.hint}
                      </span>
                    ) : null}
                  </td>
                  <td className="px-3 py-2">
                    {money(d.revenueMinor, currency)}
                  </td>
                  <td className="px-3 py-2 text-slate-400">
                    {d.costUnavailable
                      ? 'н/д'
                      : d.costMinor == null
                        ? '—'
                        : money(d.costMinor, currency)}
                  </td>
                  <td
                    className={`px-3 py-2 ${
                      d.resultMinor != null && d.resultMinor < 0
                        ? 'text-rose-400'
                        : ''
                    }`}
                  >
                    {d.resultMinor == null
                      ? '—'
                      : money(d.resultMinor, currency)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {isSuperAdmin ? (
        <section className="card space-y-3 p-4">
          <h3 className="text-sm font-medium text-white">Настройки</h3>
          <p className="text-xs text-slate-500">
            УСН — оценка каждый месяц (платёж раз в квартал). Пороги ФОТ — цели
            клуба.
          </p>
          <div className="grid gap-2 sm:grid-cols-3">
            <label className="text-xs text-slate-400">
              УСН %
              <input
                className="input mt-1 w-full"
                value={usnRate}
                onChange={(e) => setUsnRate(e.target.value)}
              />
            </label>
            <label className="text-xs text-slate-400">
              ФОТ предупреждение %
              <input
                className="input mt-1 w-full"
                value={fotWarn}
                onChange={(e) => setFotWarn(e.target.value)}
              />
            </label>
            <label className="text-xs text-slate-400">
              ФОТ критично %
              <input
                className="input mt-1 w-full"
                value={fotCrit}
                onChange={(e) => setFotCrit(e.target.value)}
              />
            </label>
          </div>
          <button
            type="button"
            className="btn-secondary"
            disabled={busy}
            onClick={() =>
              void onSaveSettings({
                usnRatePct: Number(usnRate),
                fotShareWarnPct: Number(fotWarn),
                fotShareCriticalPct: Number(fotCrit),
              })
            }
          >
            Сохранить настройки
          </button>
        </section>
      ) : null}
    </div>
  );
}

function ExpenseTable({
  title,
  rows,
  currency,
}: {
  title: string;
  rows: FinanceAnalyticsReport['expensesClub'];
  currency: string;
}) {
  return (
    <div className="space-y-1">
      <p className="text-xs text-slate-500">{title}</p>
      <div className="card overflow-x-auto p-0">
        <table className="w-full min-w-[420px] text-left text-sm">
          <thead className="border-b border-slate-800 text-xs text-slate-500">
            <tr>
              <th className="px-3 py-2">Статья</th>
              <th className="px-3 py-2">Сумма</th>
              <th className="px-3 py-2">Δ</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} className="border-b border-slate-800/60">
                <td className="px-3 py-2 text-slate-200">
                  {r.label}
                  {r.reimbursable ? (
                    <span className="ml-2 text-[10px] text-amber-300/90">
                      возмещаемая
                    </span>
                  ) : null}
                </td>
                <td className="px-3 py-2">{money(r.amountMinor, currency)}</td>
                <td className={`px-3 py-2 ${deltaClass(r.deltaPct)}`}>
                  {pct(r.deltaPct)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ExpenseRow({
  entry,
  currency,
  busy,
  onDelete,
}: {
  entry: FinanceExpenseEntryDto;
  currency: string;
  busy?: boolean;
  onDelete: (id: string) => Promise<void>;
}) {
  return (
    <tr className="border-b border-slate-800/60">
      <td className="px-3 py-2 text-slate-400">{entry.entryDate}</td>
      <td className="px-3 py-2">
        {entry.label}
        {entry.isCash ? (
          <span className="ml-2 text-[10px] text-slate-500">нал</span>
        ) : null}
        {entry.note ? (
          <span className="mt-0.5 block text-[11px] text-slate-500">
            {entry.note}
          </span>
        ) : null}
      </td>
      <td className="px-3 py-2">{money(entry.amountMinor, currency)}</td>
      <td className="px-3 py-2 text-right">
        <button
          type="button"
          className="text-xs text-rose-400"
          disabled={busy}
          onClick={() => void onDelete(entry.id)}
        >
          Удалить
        </button>
      </td>
    </tr>
  );
}
