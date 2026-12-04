import { useEffect, useState } from 'react';
import { ClaimForm } from './ClaimForm';
import { claimKey, loadCabinet, policyKey, readDemoList, type Claim, type Policy } from './claims';
import { version } from './insurance';

export function Cabinet({ formatMoney, events }: {
  formatMoney: (amount: number) => string;
  events: Record<string, string>;
}) {
  const [selected, select] = useState<string>();
  const [opened, open] = useState<string>();
  const [saved, setSaved] = useState(false);
  const [serverCabinet, setServerCabinet] = useState<Awaited<ReturnType<typeof loadCabinet>>>();
  const [serverError, setServerError] = useState(false);
  const [revision, refresh] = useState(0);
  useEffect(() => {
    let active = true;
    loadCabinet().then(data => {
      if (active) {
        setServerCabinet(data);
        setServerError(false);
      }
    }, () => {
      if (active) setServerError(true);
    });
    return () => { active = false; };
  }, [revision]);
  let policies: Policy[] = [];
  let claims: Claim[] = [];
  let storageError = false;
  try {
    policies = readDemoList<Policy>(policyKey);
    claims = readDemoList<Claim>(claimKey);
  } catch {
    storageError = true;
  }
  if (serverCabinet) {
    const managedIds = new Set(serverCabinet.policies.map(policy => policy.id));
    policies = [...serverCabinet.policies, ...policies.filter(policy => !managedIds.has(policy.id))];
    claims = [...serverCabinet.claims, ...claims.filter(claim => !managedIds.has(claim.id))];
  }
  const now = Date.now();

  return (
    <section id="cabinet" aria-labelledby="cabinet-title">
      <div className="cabinet-heading">
        <div>
          <h1 id="cabinet-title">Страховой кабинет</h1>
          <p>Ваши демо-полисы и решения по заявлениям</p>
        </div>
        <a className="cabinet-action" href="/">Открыть каталог</a>
      </div>
      {storageError && <p role="alert">Не удалось загрузить данные кабинета из браузера.</p>}
      {serverError && <p role="alert">Не удалось загрузить полисы с сервера.{' '}
        <button type="button" onClick={() => refresh(value => value + 1)}>Повторить</button>
      </p>}
      {!serverCabinet && !serverError && <p role="status">Загружаем полисы…</p>}
      <p role="status">{saved ? 'Заявление сохранено в истории полиса.' : ''}</p>
      {serverCabinet && !serverError && !storageError && policies.length === 0 && (
        <article className="cabinet-empty">
          <h3>У вас пока нет полисов</h3>
          <p>Выберите вещь в демо-магазине и оформите защиту. Полис появится здесь.</p>
        </article>
      )}
      <div className="policy-list">
        {policies.slice().reverse().map((policy) => {
          const history = claims.filter((claim) => claim.id === policy.id).reverse();
          const active = policy.end >= now;
          return (
            <article key={policy.id} className="policy-card">
              <div className="policy-summary">
                <div className="policy-title">
                  <div><h3>{policy.name}</h3><span>{policy.id}</span></div>
                  <span className={active ? 'policy-status positive' : 'policy-status'}>
                    {active ? 'Действует' : 'Истёк'}
                  </span>
                </div>
                <dl className="policy-facts">
                  <div><dt>Действует до</dt><dd>{new Date(policy.end).toLocaleDateString('ru-RU',
                    policy.managed ? { timeZone: 'UTC' } : undefined)}</dd></div>
                  <div><dt>Остаток лимита</dt><dd>{formatMoney(policy.remaining)}</dd></div>
                  {policy.version === version && <div><dt>Покрытие</dt><dd>Падение, попадание жидкости</dd></div>}
                </dl>
                {policy.price > 0 && (
                  <div className="policy-limit">
                    <progress aria-label="Остаток страхового лимита" value={policy.remaining} max={policy.price} />
                    <span>Первоначальный лимит {formatMoney(policy.price)}</span>
                  </div>
                )}
              </div>
              {selected === policy.id ? (
                <ClaimForm policy={policy} events={events} onClose={() => select(undefined)}
                  onSaved={id => {
                    if (policy.managed) refresh(value => value + 1);
                    select(undefined);
                    open(id);
                    setSaved(true);
                  }} />
              ) : (
                <div className="policy-claim-action">
                  <button type="button" disabled={(!policy.managed && storageError) || selected !== undefined}
                    onClick={() => { select(policy.id); setSaved(false); }}>Подать заявление</button>
                </div>
              )}
              <div className="policy-history">
                <h4>История заявлений {history.length > 0 && <span>({history.length})</span>}</h4>
                {history.length === 0 ? <p>По этому полису пока нет заявлений.</p> : (
                  <ul>
                    {history.map((claim, index) => {
                      const id = claim.claimId ?? `${policy.id}-legacy-${index}`;
                      const status = claim.status ?? (claim.ok ? 'approved' : 'denied');
                      const label = { approved: 'Одобрено', denied: 'Отказано', needs_information: 'Ожидает уточнения' }[status];
                      const tone = { approved: ' positive', denied: ' declined', needs_information: '' }[status];
                      return (
                        <li key={id}>
                          <details open={opened === id} onToggle={event => {
                            if (event.currentTarget.open) open(id);
                            else if (opened === id) open(undefined);
                          }}>
                            <summary className="claim-heading">
                              <span>{events[claim.event] ?? (claim.event || 'Заявление')}{claim.date ? ` · ${claim.date.split('-').reverse().join('.')}` : ''}</span>
                              <span className={'policy-status' + tone}>{label}</span>
                            </summary>
                            <div className="claim-details">
                              <p className="claim-source">{claim.source === 'ai' ? 'Рассмотрение GigaChat' : 'Демо · расчёт по правилам'}</p>
                              <p className="claim-source">Полис {claim.id}</p>
                              <p className="claim-amount">Компенсация <b>{claim.payout === null ? 'не определена' : formatMoney(claim.payout)}</b></p>
                              {claim.explanation && <p>{claim.explanation}</p>}
                              {claim.description && <p className="claim-description"><b>Описание</b> {claim.description}</p>}
                              {claim.citations?.map((citation, index) => (
                                <blockquote key={index}><b>{citation.clause_id}</b> {citation.quote}</blockquote>
                              ))}
                              {claim.quote && <blockquote>{claim.quote}</blockquote>}
                              {!claim.quote && !claim.citations?.length && <p>Цитата из условий пока недоступна.</p>}
                              {claim.questions?.length ? <ul>{claim.questions.map((question, index) => <li key={index}>{question}</li>)}</ul> : null}
                            </div>
                          </details>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
