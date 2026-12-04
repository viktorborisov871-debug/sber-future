export interface Product {
  id: string;
  name: string;
  category: string;
  detail: string;
  price: number;
}

export const products: Product[] = [
  { id: 'phone', name: 'iPhone 13 Pro', category: 'Смартфоны', detail: '128 ГБ · ProMotion', price: 74990 },
  { id: 'laptop', name: 'MacBook Pro 14″', category: 'Компьютеры', detail: '14 дюймов · Space Grey', price: 149990 },
  { id: 'watch', name: 'Apple Watch Series 4', category: 'Аксессуары', detail: 'GPS · Gold', price: 19990 },
  { id: 'headphones', name: 'Beats Flex', category: 'Аудио', detail: 'Беспроводные наушники', price: 6990 },
  { id: 'tablet', name: 'Galaxy Tab S8+', category: 'Компьютеры', detail: '12,4 дюйма · Graphite', price: 59990 },
  { id: 'speaker', name: 'Amazon Echo Plus', category: 'Аудио', detail: 'Умная колонка · Bluetooth', price: 12990 },
];

export const cartKey = 'sber-future.shop.cart.v1';
export type Cart = Record<string, number>;
export function readCart(): Cart {
  try {
    const saved = JSON.parse(localStorage.getItem(cartKey) || '{}');
    return Object.fromEntries(products.flatMap(({ id }) =>
      Number.isInteger(saved?.[id]) && saved[id] > 0 && saved[id] <= 99 ? [[id, saved[id]]] : []));
  } catch {
    return {};
  }
}
