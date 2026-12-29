import { createContext, useContext } from 'react';
import type { BlogStyle, CathiMode, CathiUiState } from '@/theme/cathiV4';

export interface CathiBlogThemeContextValue {
  ui: CathiUiState;
  setTheme: (theme: string) => void;
  setMode: (mode: CathiMode) => void;
  setStyle: (style: BlogStyle) => void;
}

export const CathiBlogThemeContext = createContext<CathiBlogThemeContextValue | null>(null);

export function useCathiBlogTheme(): CathiBlogThemeContextValue {
  const ctx = useContext(CathiBlogThemeContext);
  if (!ctx) {
    throw new Error('useCathiBlogTheme 必须在 CathiBlogLayout 内使用');
  }
  return ctx;
}