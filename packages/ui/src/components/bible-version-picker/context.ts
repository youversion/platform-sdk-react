'use client';

import { createContext, useContext } from 'react';
import type { BibleVersion, Language } from '@youversion/platform-core';

export type RecentVersion = Pick<
  BibleVersion,
  'id' | 'title' | 'localized_abbreviation' | 'abbreviation' | 'organization_id'
>;

export type LanguageListItem = Pick<Language, 'id' | 'display_names'> & {
  language?: string;
};

export type BibleVersionPickerPressData = {
  versionId: number;
  languageId: string;
};

export type BibleVersionPickerContentProps = {
  open?: boolean;
  onRequestClose?: () => void;
};

export type BibleLanguagePickerContentProps = {
  open?: boolean;
  onRequestClose?: () => void;
};

export type PickerView = 'versions' | 'languages' | 'languageSearch';

export type BibleVersionPickerContextType = {
  versionId: number;
  setVersionId: (versionId: number) => void;
  background: 'light' | 'dark';
  side: 'top' | 'right' | 'bottom' | 'left';
  languages: Pick<Language, 'id' | 'display_names' | 'speaking_population'>[];
  totalLanguages: number;
  totalVersions: number;
  selectedLanguageId: string;
  setSelectedLanguageId: (id: string) => void;
  searchQuery: string;
  setSearchQuery: (query: string) => void;
  languageSearchQuery: string;
  setLanguageSearchQuery: (query: string) => void;
  filteredLanguages: LanguageListItem[];
  isLoadingLanguages: boolean;
  closeLanguagePanel: () => void;
  closeLanguageSearch: () => void;
  resetLanguageSearch: () => void;
  suggestedLanguages: Pick<Language, 'id' | 'display_names'>[];
  filteredVersions: BibleVersion[];
  filteredRecentVersions: RecentVersion[];
  view: PickerView;
  setView: (view: PickerView) => void;
  headerOwnsChrome: boolean;
  recentVersions: RecentVersion[];
  addRecentVersion: (version: RecentVersion) => void;
  isPopoverOpen: boolean;
  setIsPopoverOpen: (open: boolean) => void;
  versionsLoading: boolean;
  onVersionPickerPress?: (data: BibleVersionPickerPressData) => void;
};

export const BibleVersionPickerContext = createContext<BibleVersionPickerContextType | null>(null);

export function useBibleVersionPickerContext(): BibleVersionPickerContextType {
  const context = useContext(BibleVersionPickerContext);
  if (!context) {
    throw new Error('BibleVersionPicker components must be used within BibleVersionPicker.Root');
  }
  return context;
}
