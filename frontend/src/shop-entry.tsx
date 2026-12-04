import { createRoot } from 'react-dom/client';
import { Cabinet } from './Cabinet';
import { events, formatRubles, FutureLab } from './main';
import { Header } from './ui';
import { readCart } from './catalog';
import { Shop } from './Shop';
import './shop.css';

function App() {
  const path = location.pathname.replace(/\/$/, '');
  const isCabinet = path === '/cabinet' || location.hash === '#cabinet';
  if (!isCabinet && path !== '/lab') return <Shop />;

  const count = Object.values(readCart()).reduce((sum, quantity) => sum + quantity, 0);
  return (
    <div className="shop">
      <Header count={count} />
      <main>
        {isCabinet ? <Cabinet formatMoney={formatRubles} events={events} /> : <FutureLab />}
      </main>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
