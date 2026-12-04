import type { Product } from './catalog';

export const version = 'demo-v1';
export type Offer = { sentences: string[]; premium_rub: number; policy_version: string };
export const money = (value: number) => value.toLocaleString('ru-RU') + ' ₽';
const pending = new Map<string, Promise<Offer>>();

export function getOffer(product: Product, live: boolean): Promise<Offer> {
  const key = JSON.stringify([product.id, product.price, version, live]);
  const existing = pending.get(key);
  if (existing) return existing;
  const request = live ? fetchOffer(product) : Promise.resolve({
    premium_rub: Math.floor((product.price * 5 + 50) / 100), policy_version: version,
    sentences: ['Защита действует при случайном падении или попадании жидкости.',
      'Потеря, кража и естественный износ исключены.',
      'Выплата ограничена подтверждённым ущербом и остатком лимита устройства.'],
  });
  pending.set(key, request);
  request.catch(() => pending.delete(key));
  return request;
}

async function fetchOffer(product: Product): Promise<Offer> {
  let response: Response;
  try {
    response = await fetch('/api/ai/offers', {method:'POST', headers:{'Content-Type':'application/json'},
      body: JSON.stringify({name: product.name, value_rub: product.price}), signal:AbortSignal.timeout(45000)});
  } catch { throw new Error('Нет соединения с сервисом предложений.'); }
  const errors: Record<number,string> = {404:'ИИ-модуль не подключён.',422:'Сервис отклонил параметры товара.',
    502:'Не удалось получить корректный ответ GigaChat.',503:'Сервис GigaChat временно недоступен.'};
  if (!response.ok) throw new Error(errors[response.status] || 'Ошибка сервиса предложений.');
  const data = await response.json() as Offer;
  if (data.policy_version !== version || !Number.isSafeInteger(data.premium_rub) || data.premium_rub < 0 ||
    !Array.isArray(data.sentences) || data.sentences.length !== 3 || !data.sentences.every(s=>typeof s==='string' && s.trim()))
    throw new Error('Версия условий или формат предложения не поддерживается.');
  return data;
}

export type OrderLine = {product: Product; quantity: number; offer?: Offer};
export type Receipt = {id:string; total:number; policies:string[]};
