import { useEffect } from 'react';
import { Outlet } from 'react-router-dom';
import { Header } from '@/components/layout/Header';
import { Footer } from '@/components/layout/Footer';
import { PageTransition } from '@/components/animations/PageTransition';
import { useUIStore } from '@/stores/uiStore';

export default function PublicLayout() {
  const { themeMode, setThemeMode } = useUIStore();

  useEffect(() => {
    setThemeMode(themeMode);
    // Re-evaluate auto mode every minute
    if (themeMode === 'auto') {
      const interval = setInterval(() => setThemeMode('auto'), 60000);
      return () => clearInterval(interval);
    }
  }, []);

  return (
    <div className="flex min-h-screen flex-col">
      <Header />
      <main className="flex-1 pb-16">
        <PageTransition>
          <Outlet />
        </PageTransition>
      </main>
      <Footer />
    </div>
  );
}
