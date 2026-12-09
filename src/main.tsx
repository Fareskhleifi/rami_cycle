import { applyMotion, loadPrefs } from '@/lib/feedback';
import { StrictMode, Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { registerSW } from 'virtual:pwa-register';
import '@/styles/index.css';
import { I18nProvider } from '@/lib/i18n';
import LocalApp from '@/pages/local/LocalApp';

registerSW({ immediate: true });
document.documentElement.dataset.theme = localStorage.getItem('rc.theme') ?? 'light';
applyMotion(loadPrefs());

// The online app (Supabase) is a separate lazily-loaded chunk: pass-and-play (/local) never loads it,
// so local games never touch the Supabase client, a session, or the network.
const OnlineApp = lazy(() => import('@/OnlineApp'));
const isLocal = location.pathname === '/local' || location.pathname.startsWith('/local/');

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <I18nProvider>
      {isLocal ? (
        <BrowserRouter>
          <LocalApp />
        </BrowserRouter>
      ) : (
        <Suspense fallback={null}>
          <OnlineApp />
        </Suspense>
      )}
    </I18nProvider>
  </StrictMode>,
);
