import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from '@/components/theme-provider';
import ThemedApp from './ThemedApp';
import './index.css';

// Screens share one cache, so returning to a screen shows its data at once instead of
// re-requesting it. Data stays fresh for five minutes; a failed load waits for Try again.
const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 5 * 60_000, retry: false, refetchOnWindowFocus: false },
  },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ThemeProvider defaultTheme="system" storageKey="yv-sdk-demo-theme">
        <ThemedApp />
      </ThemeProvider>
    </QueryClientProvider>
  </StrictMode>,
);
