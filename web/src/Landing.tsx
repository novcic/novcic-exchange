import { Link } from 'react-router-dom';
import { ArrowIcon } from './NavigationIcons';

export function Logo() {
  return <span className="logo"><span className="logo-mark">N</span>novčić<span className="logo-dot">.</span></span>;
}

const products = [
  {
    id: 'up-down', name: 'Up/Down', to: '/up-down',
    description: 'Will Bitcoin rise or fall in the next five minutes? Make your pick and watch it live.',
    icon: <path d="M7 20V4m-5 5 5-5 5 5m5-5v16m-5-5 5 5 5-5" />,
  },
  {
    id: 'recurring', name: 'Recurring buys', to: '/invest?tab=Recurring%20buys',
    description: 'Choose how much to spend on Bitcoin and set an hourly, daily or weekly schedule.',
    icon: <><rect x="3" y="5" width="18" height="16" rx="3" /><path d="M7 3v4m10-4v4M3 10h18m-12 5 2 2 4-4" /></>,
  },
  {
    id: 'earn', name: 'Earn', to: '/invest',
    description: 'Lend BTC or USDT and earn a share of the interest borrowers pay.',
    icon: <path d="M12 21v-4C6 17 3 14 3 9c6 0 9 3 9 8Zm0-4v-5C12 6 16 3 22 3c0 6-4 10-10 10M6 21h12" />,
  },
];

export default function Landing({ signedIn }: { signedIn: boolean }) {
  return (
    <div className="home">
      <main>
        <section className="home-hero">
          <div className="home-copy">
            <div className="home-kicker">
              <svg viewBox="0 0 28 20" aria-hidden="true">
                <path d="M1 15a13 13 0 0 1 13-1 13 13 0 0 1 13 1M4 18h20M8 12a6 6 0 1 1 12 0M14 1v2M3 11h2m18 0h2M6 4l1.5 1.5M22 4l-1.5 1.5" />
              </svg>
              Welcome to Novčić
            </div>
            <h1>Trade Bitcoin<br /><span>at your pace.</span></h1>
            <p>Buy and sell as the market moves, schedule regular purchases and track your portfolio over time.</p>
            <div className="home-actions">
              <Link className="button" to={signedIn ? '/trade' : '/register'}>
                {signedIn ? 'Start trading' : 'Create account'} <ArrowIcon direction="right" />
              </Link>
              <Link className="outline-button" to={signedIn ? '/analytics' : '/trade'}>
                {signedIn ? 'View analytics' : 'Explore the market'}
              </Link>
            </div>
          </div>
          <div className="home-landscape" aria-hidden="true">
            <img src="/assets/meadow.svg" width="660" height="456" alt="" />
            <img className="home-sun" src="/assets/btc.svg" width="98" height="98" alt="" />
          </div>
        </section>
        <section className="home-products" aria-label="Explore products">
          {products.map(({ id, name, to, description, icon }) => (
            <Link key={id} to={to} aria-label={name} aria-describedby={id}>
              <span className="home-symbol">
                <svg viewBox="0 0 24 24" aria-hidden="true">{icon}</svg>
              </span>
              <h2>{name}</h2>
              <ArrowIcon />
              <p id={id}>{description}</p>
            </Link>
          ))}
        </section>
      </main>
      <footer>
        <Logo />
        <Link to="/trading-rules">Trading rules</Link>
        <a href="https://novcic.nk.ax/docs/">Guides <ArrowIcon /></a>
      </footer>
    </div>
  );
}
