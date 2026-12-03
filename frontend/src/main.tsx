import { useState, type FormEvent } from 'react';
import { products } from './catalog';

export const events = {
  drop: 'Падение',
  water: 'Попадание жидкости',
  lost: 'Потеря',
  theft: 'Кража',
  wear: 'Износ',
};

type Simulation = {
  premium: number;
  payout: number;
  without_policy: number;
  with_policy: number;
  rule: string;
  effective_limit: number;
  decision: keyof typeof decisions;
};

const decisions = {
  covered: 'Событие покрывается',
  excluded: 'Событие исключено из покрытия',
  limit_exhausted: 'Лимит исчерпан',
  outside_term: 'Событие вне срока действия полиса',
  within_deductible: 'Ущерб в пределах франшизы',
};

const rubles = new Intl.NumberFormat('ru-RU', {
  style: 'currency',
  currency: 'RUB',
  maximumFractionDigits: 0,
});

export const formatRubles = (value: number) => rubles.format(value);

export function FutureLab() {
  const productId = new URLSearchParams(location.search).get('product');
  const product = products.find((item) => item.id === productId);
  const demoUrl = product ? '/demo/index.html?' + new URLSearchParams({
    name: product.name,
    price: String(product.price),
  }) : '/demo/index.html';
  const [result, setResult] = useState<Simulation | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function simulate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setResult(null);
    setError('');
    const value = Number(form.get('value'));
    const limitInput = form.get('remaining_limit');
    const remainingLimit = limitInput === '' ? null : Number(limitInput);
    if (remainingLimit !== null && remainingLimit > value) {
      setError('Остаток лимита не может превышать стоимость вещи.');
      return;
    }
    const deductible = Number(form.get('deductible'));
    const policyStart = String(form.get('policy_start') ?? '');
    const policyEnd = String(form.get('policy_end') ?? '');
    const eventDate = String(form.get('event_date') ?? '');
    if (deductible > value) {
      setError('Франшиза не может превышать стоимость вещи.');
      return;
    }
    if ((policyStart || policyEnd || eventDate) && (!policyStart || !policyEnd || !eventDate)) {
      setError('Для проверки срока укажите все три даты.');
      return;
    }
    if (policyStart > policyEnd) {
      setError('Дата окончания полиса предшествует началу.');
      return;
    }
    setLoading(true);

    try {
      const response = await fetch('/api/simulations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          value,
          remaining_limit: remainingLimit,
          deductible,
          policy_start: policyStart || null,
          policy_end: policyEnd || null,
          event_date: eventDate || null,
          damage: Number(form.get('damage')),
          event: form.get('event'),
        }),
      });
      if (!response.ok) throw new Error('Расчёт недоступен');
      setResult(await response.json());
    } catch {
      setError('Не удалось выполнить расчёт. Проверьте, что сервер запущен, и повторите попытку.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <h1>Future Lab</h1>
      <p className="intro">{product ? product.name + ' · ' + formatRubles(product.price) : 'Сравните расходы с демо-полисом и без него.'}</p>
      <div className="lab">
      <form className="panel" onSubmit={simulate} onChange={() => { setResult(null); setError(''); }}>
        <h2>Параметры расчёта</h2>
        <fieldset disabled={loading}>
        <label>Стоимость вещи, ₽<input name="value" type="number" min="1" max="10000000" defaultValue={product?.price ?? 40000} required /></label>
        <label>Сумма ущерба, ₽<input name="damage" type="number" min="1" max="10000000" defaultValue={Math.min(product?.price ?? 18000, 18000)} required /></label>
        <label>Остаток лимита, ₽<input name="remaining_limit" type="number" min="0" max="10000000" placeholder="По умолчанию — стоимость вещи" /></label>
        <label>Событие<select name="event">
          {Object.entries(events).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        <details className="lab-terms">
          <summary>Франшиза и срок полиса</summary>
          <label>Безусловная франшиза, ₽<input name="deductible" type="number" min="0" max="10000000" defaultValue="0" /></label>
          <p>Для проверки срока заполните все три даты.</p>
          <label>Начало действия полиса<input name="policy_start" type="date" /></label>
          <label>Окончание действия полиса<input name="policy_end" type="date" /></label>
          <label>Дата события<input name="event_date" type="date" /></label>
        </details>
        <button disabled={loading}>{loading ? 'Рассчитываем…' : 'Рассчитать'}</button>
        </fieldset>
      </form>
      <section className="panel result" aria-live="polite">
        <h2>Сравнение расходов</h2>
        {!result && !error && <p>{loading ? 'Получаем расчёт…' : 'Укажите параметры и нажмите «Рассчитать».'}</p>}
        {error && <p>{error}</p>}
        {result && <>
          <div className="comparison">
            <article>Без полиса<strong>{rubles.format(result.without_policy)}</strong></article>
            <article>С полисом<strong>{rubles.format(result.with_policy)}</strong></article>
          </div>
          <p><strong>{decisions[result.decision]}</strong> · Лимит {rubles.format(result.effective_limit)}</p>
          <h3>{result.with_policy <= result.without_policy ? 'Экономия' : 'Дополнительные расходы'} · {formatRubles(Math.abs(result.without_policy - result.with_policy))}</h3>
          <p>Цена защиты {rubles.format(result.premium)}. Выплата {rubles.format(result.payout)}.</p>
          <details><summary>Основание расчёта</summary><p>{result.rule}</p></details>
        </>}
      </section>
      </div>
      <a className="action" href={demoUrl}>{product ? 'Оформить демо-защиту' : 'Открыть HTML-прототип'}</a>
    </>
  );
}
