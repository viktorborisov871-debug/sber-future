import { useRef, useState, type FormEvent } from 'react';
import { claimDate, submitClaim, type Policy } from './claims';
import { version } from './insurance';

type Field = 'date' | 'description' | 'damage' | 'event';

export function ClaimForm({ policy, events, onClose, onSaved }: {
  policy: Policy;
  events: Record<string, string>;
  onClose: () => void;
  onSaved: (claimId: string) => void;
}) {
  const [source, setSource] = useState<'demo' | 'ai'>('demo');
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const pendingClaim = useRef<{ signature: string; id: string } | null>(null);
  const today = claimDate(policy, Date.now());

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked.current) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const date = String(fields.get('date') ?? '');
    const description = String(fields.get('description') ?? '').trim();
    const damage = Number(fields.get('damage'));
    const eventCode = String(fields.get('event') ?? '');
    const invalid: typeof errors = {};
    if (!date || date > claimDate(policy, Date.now())) invalid.date = 'Укажите дату происшествия без даты в будущем.';
    if (!description || description.length > 3000) invalid.description = 'Опишите происшествие (от 1 до 3000 символов).';
    if (!Number.isSafeInteger(damage) || damage < 1 || damage > 10_000_000) invalid.damage = 'Укажите целую сумму от 1 до 10 000 000 ₽.';
    if (source === 'demo' && !Object.hasOwn(events, eventCode)) invalid.event = 'Выберите тип происшествия.';
    setErrors(invalid);
    setFailure('');
    const first = Object.keys(invalid)[0];
    if (first) {
      (form.elements.namedItem(first) as HTMLElement | null)?.focus();
      return;
    }

    locked.current = true;
    setBusy(true);
    try {
      const input = { date, description, damage, event: eventCode, source };
      const signature = JSON.stringify(input);
      if (pendingClaim.current?.signature !== signature) {
        pendingClaim.current = { signature, id: crypto.randomUUID() };
      }
      const claimId = pendingClaim.current.id;
      await submitClaim(policy, input, claimId);
      onSaved(claimId);
    } catch (error) {
      setFailure(error instanceof Error && error.name === 'Error'
        ? error.message : 'Не удалось сохранить заявление. Повторите отправку.');
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  function fieldError(field: Field) {
    const message = errors[field];
    return message ? <span className="claim-error" id={`claim-${field}-error`}>{message}</span> : null;
  }

  function validation(field: Field) {
    return { 'aria-invalid': Boolean(errors[field]), 'aria-describedby': errors[field] ? `claim-${field}-error` : undefined };
  }

  return (
    <form className="claim-form" onSubmit={submit} noValidate aria-labelledby="claim-form-title">
      <h4 id="claim-form-title">Подать заявление</h4>
      <p>Полис {policy.id}</p>
      <fieldset disabled={busy}>
        {policy.managed && policy.version === version && (
          <label>Рассмотрение
            <select value={source} onChange={event => {
              setSource(event.target.value === 'ai' ? 'ai' : 'demo');
              setFailure('');
            }}>
              <option value="demo">Демо · расчёт по правилам</option>
              <option value="ai">GigaChat · решение ИИ</option>
            </select>
          </label>
        )}
        <label>Дата происшествия
          <input type="date" name="date" defaultValue={today} max={today} required {...validation('date')} />
          {fieldError('date')}
        </label>
        {source === 'demo' && (
          <label>Тип происшествия
            <select name="event" defaultValue="" required {...validation('event')}>
              <option value="">Выберите событие</option>
              {Object.entries(events).map(([key, title]) => <option key={key} value={key}>{title}</option>)}
            </select>
            {fieldError('event')}
          </label>
        )}
        <label>Описание происшествия
          <textarea name="description" rows={3} maxLength={3000} required placeholder="Например, уронил телефон, экран треснул" {...validation('description')} />
          {fieldError('description')}
        </label>
        <label>Подтверждённый ущерб, ₽
          <input name="damage" type="number" min="1" max="10000000" step="1" required {...validation('damage')} />
          {fieldError('damage')}
        </label>
        {failure && <p role="alert" className="claim-error">{failure}</p>}
        <div className="claim-actions">
          <button type="submit">{busy ? 'Рассматриваем…' : 'Отправить заявление'}</button>
          <button type="button" className="claim-secondary" onClick={onClose}>Отмена</button>
        </div>
      </fieldset>
      {busy && <p role="status">Ожидаем решение по заявлению…</p>}
    </form>
  );
}
