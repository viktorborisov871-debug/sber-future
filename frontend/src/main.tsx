import { useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { Cabinet } from './Cabinet';
import './style.css';

const events = {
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
};

const rubles = new Intl.NumberFormat('ru-RU', {
  style: 'currency',
  currency: 'RUB',
  maximumFractionDigits: 0,
});

function App() {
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
    setLoading(true);

    try {
      const response = await fetch('/api/simulations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          value,
          remaining_limit: remainingLimit,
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
    <main>
      <header><strong>Sber Future</strong><nav aria-label="Разделы"><a href="#cabinet">Страховой кабинет</a><a href="/demo/">Открыть прототип</a></nav></header>
      <h1>Future Lab</h1>
      <p>Сравните расходы с демо-полисом и без него.</p>
      <form onSubmit={simulate}>
        <label>Стоимость вещи, ₽<input name="value" type="number" min="1" max="10000000" defaultValue="40000" required /></label>
        <label>Сумма ущерба, ₽<input name="damage" type="number" min="1" max="10000000" defaultValue="18000" required /></label>
        <label>Остаток лимита, ₽<input name="remaining_limit" type="number" min="0" max="10000000" placeholder="По умолчанию — стоимость вещи" /></label>
        <label>Событие<select name="event">
          {Object.entries(events).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        <button disabled={loading}>{loading ? 'Рассчитываем…' : 'Рассчитать'}</button>
      </form>
      <section aria-live="polite">
        {error && <p>{error}</p>}
        {result && <>
          <div className="comparison">
            <article>Без полиса<strong>{rubles.format(result.without_policy)}</strong></article>
            <article>С полисом<strong>{rubles.format(result.with_policy)}</strong></article>
          </div>
          <p><strong>{decisions[result.decision]}</strong> · Лимит {rubles.format(result.effective_limit)}</p>
          <p>Цена защиты {rubles.format(result.premium)}. Выплата {rubles.format(result.payout)}.</p>
          <details><summary>Основание расчёта</summary><p>{result.rule}</p></details>
        </>}
      </section>
      <Cabinet formatMoney={(amount) => rubles.format(amount)} events={events} />
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
