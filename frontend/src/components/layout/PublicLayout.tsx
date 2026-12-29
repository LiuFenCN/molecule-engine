import { useEffect } from 'react';
import { Outlet } from 'react-router-dom';
import { Header } from '@/components/layout/Header';
import { Footer } from '@/components/layout/Footer';
import { PageTransition } from '@/components/animations/PageTransition';
import { useUIStore } from '@/stores/uiStore';
import { isBlogTemplate } from '@/lib/site';
import CathiBlogLayout from '@/components/blog/CathiBlogLayout';

export default function PublicLayout() {
  // 博客模板站点接管为 Cat Island UI v4 经典博客皮肤；导航等其它模板继续保持原布局。
  if (isBlogTemplate()) {
    return <CathiBlogLayout />;
  }
  return <LegacyPublicLayout />;
}

function LegacyPublicLayout() {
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