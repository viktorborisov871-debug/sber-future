import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './dashboard.css';

const shops = ['ozon', 'dns'] as const;
const shopNames = { ozon: 'Ozon', dns: 'DNS' };
const risks = [
  ['damage', 'Случайное повреждение'],
  ['liquid', 'Попадание жидкости'],
  ['voltage', 'Перепад напряжения'],
] as const;
const numbers = new Intl.NumberFormat('ru-RU');

type Metric = { store: string; signal: string; count: number };

function validMetric(value: unknown): value is Metric {
  if (!value || typeof value !== 'object') return false;
  const item = value as Partial<Metric>;
  return typeof item.store === 'string' && typeof item.signal === 'string' &&
    Number.isSafeInteger(item.count) && item.count! >= 0;
}

function Dashboard() {
  const [metrics, setMetrics] = useState<Metric[]>([]);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setState('loading');
    async function load() {
      try {
        const response = await fetch('/api/dashboard/stats', { signal: controller.signal });
        if (!response.ok) throw new Error('Ошибка загрузки');
        const data = await response.json();
        if (!Array.isArray(data.events) || !data.events.every(validMetric)) throw new Error('Ошибка формата');
        if (!controller.signal.aborted) {
          setMetrics(data.events);
          setState('ready');
        }
      } catch {
        if (!controller.signal.aborted) setState('error');
      }
    }
    void load();
    return () => controller.abort();
  }, [revision]);

  const count = (signal: string, store?: string) => metrics
    .filter((metric) => metric.signal === signal && (!store || metric.store === store))
    .reduce((sum, metric) => sum + metric.count, 0);
  const riskTotals = risks.map(([key, label]) => ({
    key, label, considered: count('considered_' + key), purchased: count('purchased_' + key),
  })).sort((left, right) => right.considered - left.considered);
  const maximum = Math.max(1, ...riskTotals.map(({ considered }) => considered));

  return (
    <main>
      <header className="dashboard-header">
        <div>
          <a className="brand" href="/">Sber Future</a>
          <h1>Статистика защиты техники</h1>
          <p>Запросы Future Lab и оформление учебных полисов на Ozon и DNS</p>
        </div>
        <button disabled={state === 'loading'} onClick={() => setRevision(revision + 1)}>
          Обновить
        </button>
      </header>

      {state === 'loading' && <p role="status">Загружаем статистику…</p>}
      {state === 'error' && <p role="alert">Статистика недоступна. Проверьте соединение и обновите страницу.</p>}
      {state === 'ready' && (
        <>
          {metrics.length === 0 && <p role="status">Пока нет событий. Запустите Future Lab или оформите учебный полис.</p>}
          <dl className="totals">
            <div><dt>Запросы анализа</dt><dd>{numbers.format(count('analyses'))}</dd></div>
            <div><dt>Учебные полисы</dt><dd>{numbers.format(count('issued'))}</dd></div>
            <div><dt>Активация в день покупки</dt><dd>{numbers.format(count('instant'))}</dd></div>
          </dl>
          <section className="dashboard-section">
            <h2>По магазинам</h2>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr><th scope="col">Магазин</th><th scope="col">Анализ</th><th scope="col">Полисы</th><th scope="col">С осмотром</th></tr>
                </thead>
                <tbody>{shops.map((shop) => (
                  <tr key={shop}>
                    <th scope="row">{shopNames[shop]}</th>
                    <td>{numbers.format(count('analyses', shop))}</td>
                    <td>{numbers.format(count('issued', shop))}</td>
                    <td>{numbers.format(count('instant', shop))}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          </section>
          <section className="dashboard-section">
            <h2>Что хотят защитить</h2>
            <ul className="risk-totals">
              {riskTotals.map(({ key, label, considered, purchased }) => (
                <li key={key}>
                  <div><label htmlFor={'risk-' + key}>{label}</label><span>{numbers.format(considered)} в анализе · {numbers.format(purchased)} в полисах</span></div>
                  <meter id={'risk-' + key} value={considered} min={0} max={maximum} />
                </li>
              ))}
            </ul>
            <p className="caption">В одном запросе можно выбрать несколько рисков. Данные показаны в агрегированном виде.</p>
          </section>
        </>
      )}
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<Dashboard />);
