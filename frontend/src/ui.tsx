import { useState } from 'react';
import { type Product } from './catalog';

const paths = {
  shield: 'M12 2 21 6v6c0 5-4 8-9 10-5-2-9-5-9-10V6z M8 12l3 3 5-6',
  bag: 'M4 8h16l1 13H3z M8 9V7a4 4 0 0 1 8 0v2',
  bin: 'M3 6h18 M9 6V3h6v3 M6 6l1 15h10l1-15 M10 10v7 M14 10v7',
  plus: 'M12 5v14 M5 12h14',
  next: 'M4 12h15 M13 5l7 7-7 7',
};
export function Icon({name}: {name: keyof typeof paths}) {
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]}/></svg>;
}
export function Header({count}: {count:number}) {
  const active = (path:string) => location.pathname.replace(/\/$/,'') === path ? 'page' : undefined;
  return <header className="bar"><a className="brand" href="/"><i><Icon name="shield"/></i>Sber Future</a>
    <nav aria-label="Основная навигация"><a aria-current={active('')} href="/">Каталог</a><a aria-current={active('/lab')} href="/lab">Future Lab</a><a aria-current={active('/cabinet')} href="/cabinet">Страховой кабинет</a></nav>
    <a className="bag" aria-current={active('/cart')} href="/cart"><Icon name="bag"/>Корзина <b aria-live="polite">{count}</b></a></header>;
}
export function ProductPhoto({product}: {product:Product}) {
  const [failed, setFailed] = useState(false);
  return <div className={'photo '+product.id}><img alt={failed ? 'Фото временно недоступно' : product.name} src={failed ? '/products/placeholder.svg' : '/products/'+product.id+'.webp'} onError={()=>setFailed(true)}/></div>;
}
