'use client';

import type {
  TrainerCalendarEvent,
  TrainerClientLookupResult,
} from '@fitgo/shared-types';
import { ResponsiveSheet } from '@fitgo/forma-ui';
import { useEffect, useMemo, useState } from 'react';
import { useTrainerUiV2 } from '@/components/trainer-shell/trainer-ui-v2';
import { DateField, TimeField } from '@/components/ui/date-field';
import { api } from '@/lib/api';
import { getToken } from '@/lib/auth';

type ClientOpt = {
  id: string;
  firstName: string;
  lastName: string;
  phone?: string;
};

type MemberDraft = {
  clientId: string;
  nameQuery: string;
  phone: string;
  firstName: string;
  lastName: string;
  lookup: TrainerClientLookupResult | null;
  hint: string;
};

function emptyMember(): MemberDraft {
  return {
    clientId: '',
    nameQuery: '',
    phone: '+375',
    firstName: '',
    lastName: '',
    lookup: null,
    hint: '',
  };
}

function memberFromClient(c: {
  clientId: string;
  clientName: string;
}): MemberDraft {
  const parts = c.clientName.trim().split(/\s+/);
  return {
    ...emptyMember(),
    clientId: c.clientId,
    firstName: parts[0] ?? '',
    lastName: parts.slice(1).join(' ') || parts[0] || '',
    hint: c.clientName,
  };
}

function toLocalDate(iso: string) {
  const d = new Date(iso);
  const local = new Date(d.getTime() - d.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 10);
}

function toLocalTime(iso: string) {
  const d = new Date(iso);
  const local = new Date(d.getTime() - d.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(11, 16);
}

function memberPayload(m: MemberDraft) {
  if (m.clientId) return { clientId: m.clientId };
  return {
    phone: m.phone,
    firstName: m.firstName.trim(),
    lastName: m.lastName.trim(),
    clientExternalId: m.lookup?.externalId,
  };
}

function memberReady(m: MemberDraft) {
  if (m.clientId) return true;
  const digits = m.phone.replace(/\D/g, '');
  return (
    digits.length >= 12 &&
    m.firstName.trim().length > 0 &&
    m.lastName.trim().length > 0
  );
}

function MemberFields({
  index,
  member,
  clients,
  onChange,
  onRemove,
  canRemove,
}: {
  index: number;
  member: MemberDraft;
  clients: ClientOpt[];
  onChange: (next: MemberDraft) => void;
  onRemove: () => void;
  canRemove: boolean;
}) {
  const filtered = useMemo(() => {
    const q = member.nameQuery.trim().toLowerCase();
    if (!q) return clients;
    return clients.filter((c) => {
      const name = `${c.firstName} ${c.lastName}`.toLowerCase();
      const p = (c.phone ?? '').replace(/\D/g, '');
      return name.includes(q) || (p && p.includes(q.replace(/\D/g, '')));
    });
  }, [clients, member.nameQuery]);

  const [looking, setLooking] = useState(false);
  const phoneDigits = member.phone.replace(/\D/g, '');
  const phoneReady = phoneDigits.length >= 12;

  useEffect(() => {
    if (!phoneReady || member.clientId) {
      setLooking(false);
      return;
    }
    const token = getToken();
    if (!token) return;
    let cancelled = false;
    const phone = member.phone;
    const t = window.setTimeout(() => {
      setLooking(true);
      api
        .trainerClientLookup(token, phone)
        .then((res) => {
          if (cancelled) return;
          if (res.clientId && clients.some((c) => c.id === res.clientId)) {
            onChange({
              ...member,
              phone,
              lookup: res,
              clientId: res.clientId,
              hint: 'Клиент найден в вашей базе',
            });
          } else if (
            res.found &&
            (res.source === '1c' || res.source === 'fitgo')
          ) {
            onChange({
              ...member,
              phone,
              lookup: res,
              firstName: res.firstName || member.firstName,
              lastName: res.lastName || member.lastName,
              clientId: res.inRoster && res.clientId ? res.clientId : '',
              hint: res.inRoster
                ? 'Клиент в базе'
                : `Найден: ${res.lastName ?? ''} ${res.firstName ?? ''}`.trim() +
                  (res.source === '1c' ? ' · 1С' : ''),
            });
          } else if (res.found === false) {
            onChange({
              ...member,
              phone,
              lookup: res,
              clientId: '',
              hint: 'Нет в 1С — введите ФИО',
            });
          } else {
            onChange({ ...member, phone, lookup: res });
          }
        })
        .catch(() => {
          if (!cancelled) onChange({ ...member, phone, lookup: null });
        })
        .finally(() => {
          if (!cancelled) setLooking(false);
        });
    }, 400);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- phone debounce only
  }, [member.phone, phoneReady, member.clientId]);

  const showGuest =
    !member.clientId ||
    member.lookup?.found === false ||
    (member.lookup?.found === true &&
      !member.lookup.inRoster &&
      member.lookup.source !== 'roster');

  return (
    <div className="space-y-2 rounded-xl border border-white/10 p-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-medium">Клиент {index + 1}</p>
        {canRemove ? (
          <button
            type="button"
            className="text-xs text-zinc-400 hover:text-zinc-200"
            onClick={onRemove}
          >
            Убрать
          </button>
        ) : null}
      </div>
      <input
        className="input w-full"
        inputMode="tel"
        placeholder="Телефон +375…"
        value={member.phone}
        onChange={(e) =>
          onChange({
            ...member,
            phone: e.target.value,
            clientId: '',
            hint: '',
            lookup: null,
          })
        }
      />
      <input
        className="input w-full"
        placeholder="Или поиск по ФИО в базе"
        value={member.nameQuery}
        onChange={(e) => onChange({ ...member, nameQuery: e.target.value })}
      />
      {looking ? <p className="text-xs text-slate-400">Ищем…</p> : null}
      {member.hint ? (
        <p className="text-sm text-slate-300">{member.hint}</p>
      ) : null}
      {showGuest ? (
        <div className="grid gap-2 sm:grid-cols-2">
          <input
            className="input"
            placeholder="Имя"
            value={member.firstName}
            onChange={(e) =>
              onChange({ ...member, firstName: e.target.value })
            }
          />
          <input
            className="input"
            placeholder="Фамилия"
            value={member.lastName}
            onChange={(e) =>
              onChange({ ...member, lastName: e.target.value })
            }
          />
        </div>
      ) : null}
      <select
        className="input"
        value={member.clientId}
        onChange={(e) =>
          onChange({
            ...member,
            clientId: e.target.value,
            hint: '',
            lookup: null,
          })
        }
      >
        <option value="">— Новый / не из списка —</option>
        {filtered.map((c) => (
          <option key={c.id} value={c.id}>
            {c.firstName} {c.lastName}
            {c.phone ? ` · ${c.phone}` : ''}
          </option>
        ))}
      </select>
    </div>
  );
}

export function SplitSessionSheet({
  clients,
  defaultDate,
  defaultStartAt,
  event,
  onClose,
  onSaved,
}: {
  clients: ClientOpt[];
  defaultDate?: string;
  defaultStartAt?: string;
  event?: TrainerCalendarEvent | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const forma = useTrainerUiV2();
  const editing = Boolean(event?.splitSessionId);
  const seedIso = event?.startAt ?? defaultStartAt;
  const [date, setDate] = useState(
    seedIso
      ? toLocalDate(seedIso)
      : (defaultDate ?? new Date().toLocaleDateString('fr-CA')),
  );
  const [time, setTime] = useState(seedIso ? toLocalTime(seedIso) : '10:00');
  const [members, setMembers] = useState<MemberDraft[]>(() => {
    const existing = event?.splitMembers ?? [];
    if (existing.length > 0) {
      return existing.slice(0, 2).map(memberFromClient);
    }
    return [emptyMember()];
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const canSubmit =
    members.length >= 1 &&
    members.length <= 2 &&
    members.every(memberReady);

  const setMember = (idx: number, next: MemberDraft) => {
    setMembers((prev) => prev.map((m, i) => (i === idx ? next : m)));
  };

  const handleSave = async () => {
    const token = getToken();
    if (!token || !canSubmit) return;
    const startAt = new Date(`${date}T${time}:00`);
    if (Number.isNaN(startAt.getTime())) {
      setError('Некорректная дата или время');
      return;
    }
    setSaving(true);
    setError('');
    const payload = {
      startAt: startAt.toISOString(),
      members: members.map(memberPayload),
    };
    try {
      if (editing && event?.splitSessionId) {
        await api.trainerUpdateSplitSession(
          token,
          event.splitSessionId,
          payload,
        );
      } else {
        await api.trainerCreateSplitSession(token, payload);
      }
      onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка');
    } finally {
      setSaving(false);
    }
  };

  const handleCancel = async () => {
    const token = getToken();
    if (!token || !event?.splitSessionId) return;
    if (!window.confirm('Отменить сплит?')) return;
    setSaving(true);
    setError('');
    try {
      await api.trainerCancelSplitSession(token, event.splitSessionId);
      onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка');
    } finally {
      setSaving(false);
    }
  };

  const body = (
    <>
      <p className="text-sm text-slate-400">
        Один слот, до двух клиентов. Без списания и контроля — только журнал.
      </p>

      <div className="grid grid-cols-2 items-start gap-3">
        <DateField label="Дата" value={date} onChange={setDate} />
        <TimeField label="Время" value={time} onChange={setTime} />
      </div>

      <div className="space-y-3">
        {members.map((m, idx) => (
          <MemberFields
            key={idx}
            index={idx}
            member={m}
            clients={clients}
            onChange={(next) => setMember(idx, next)}
            onRemove={() =>
              setMembers((prev) => prev.filter((_, i) => i !== idx))
            }
            canRemove={members.length > 1}
          />
        ))}
      </div>

      {members.length < 2 ? (
        <button
          type="button"
          className="btn-ghost w-full"
          onClick={() => setMembers((prev) => [...prev, emptyMember()])}
        >
          + Второй клиент
        </button>
      ) : null}

      {error ? <p className="text-sm text-red-400">{error}</p> : null}

      <div className="flex flex-wrap gap-2">
        {editing ? (
          <button
            type="button"
            className="btn-secondary text-red-400"
            disabled={saving}
            onClick={() => void handleCancel()}
          >
            Отменить сплит
          </button>
        ) : null}
        <button type="button" onClick={onClose} className="btn-secondary flex-1">
          Закрыть
        </button>
        <button
          type="button"
          onClick={() => void handleSave()}
          disabled={saving || !canSubmit}
          className="btn-primary flex-1 disabled:opacity-50"
        >
          {saving ? 'Сохранение…' : editing ? 'Сохранить' : 'Создать сплит'}
        </button>
      </div>
    </>
  );

  if (forma) {
    return (
      <ResponsiveSheet
        open
        onOpenChange={(o) => !o && onClose()}
        title={editing ? 'Сплит' : 'Новый сплит'}
      >
        <div className="space-y-4 pb-2">{body}</div>
      </ResponsiveSheet>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-4 sm:items-center">
      <div className="card w-full max-w-md space-y-4">
        <h3 className="text-lg font-semibold">
          {editing ? 'Сплит' : 'Новый сплит'}
        </h3>
        {body}
      </div>
    </div>
  );
}
