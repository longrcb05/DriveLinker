/**
 * @file LanguageContext.tsx
 * @description Centralized React Context Provider for Bilingual (Vietnamese - English) Internationalization.
 */

import { useState, useEffect, type ReactNode } from 'react';
import { vi } from '../locales/vi';
import { en } from '../locales/en';
import { LanguageContext, type Language } from './languageStore';

const dictionaries = { vi, en };

const STORAGE_KEY = 'dl_language';

function resolveKeyPath(obj: unknown, path: string): string | undefined {
  const keys = path.split('.');
  let current: unknown = obj;
  for (const k of keys) {
    if (current && typeof current === 'object' && k in (current as Record<string, unknown>)) {
      current = (current as Record<string, unknown>)[k];
    } else {
      return undefined;
    }
  }
  return typeof current === 'string' ? current : undefined;
}

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [language, setLanguageState] = useState<Language>(() => {
    const saved = localStorage.getItem(STORAGE_KEY);
    return saved === 'en' ? 'en' : 'vi';
  });

  const setLanguage = (lang: Language) => {
    setLanguageState(lang);
    localStorage.setItem(STORAGE_KEY, lang);
    document.documentElement.lang = lang;
  };

  const toggleLanguage = () => {
    setLanguage(language === 'vi' ? 'en' : 'vi');
  };

  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  const t = (keyPath: string, params?: Record<string, string | number>): string => {
    const dict = dictionaries[language] || dictionaries.vi;
    const fallbackDict = dictionaries.vi;

    let translation = resolveKeyPath(dict, keyPath) || resolveKeyPath(fallbackDict, keyPath) || keyPath;

    if (params) {
      Object.entries(params).forEach(([paramKey, paramVal]) => {
        translation = translation.replace(new RegExp(`\\{${paramKey}\\}`, 'g'), String(paramVal));
      });
    }

    return translation;
  };

  return (
    <LanguageContext.Provider value={{ language, setLanguage, toggleLanguage, t }}>
      {children}
    </LanguageContext.Provider>
  );
}
