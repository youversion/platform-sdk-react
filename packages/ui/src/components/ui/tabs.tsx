import * as React from 'react';
import * as TabsPrimitive from '@radix-ui/react-tabs';

import { cn } from '@/lib/utils';

function Tabs({
  className,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Root>): React.ReactElement {
  return (
    <TabsPrimitive.Root
      data-slot="tabs"
      className={cn('yv:flex yv:flex-col yv:gap-2', className)}
      {...props}
    />
  );
}

function TabsList({
  className,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.List>): React.ReactElement {
  return (
    <TabsPrimitive.List
      data-slot="tabs-list"
      className={cn(
        'yv:text-muted-foreground yv:inline-flex yv:min-h-8 yv:items-center yv:justify-center yv:rounded-full yv:border yv:border-border yv:bg-transparent yv:p-0.5',
        className,
      )}
      {...props}
    />
  );
}

function TabsTrigger({
  className,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Trigger>): React.ReactElement {
  return (
    <TabsPrimitive.Trigger
      data-slot="tabs-trigger"
      className={cn(
        'yv:data-[state=active]:bg-foreground yv:data-[state=active]:text-background yv:focus-visible:border-ring yv:focus-visible:ring-ring/50 yv:focus-visible:outline-ring yv:dark:data-[state=active]:border-input yv:text-foreground yv:leading-0 yv:inline-flex yv:h-full yv:flex-1 yv:items-center yv:justify-center yv:gap-1.5 yv:rounded-full yv:border yv:border-transparent yv:p-0 yv:text-sm yv:font-bold yv:whitespace-nowrap yv:transition-[color,box-shadow] yv:focus-visible:ring-3 yv:focus-visible:outline-1 yv:disabled:pointer-events-none yv:disabled:opacity-50 yv:[&_svg]:pointer-events-none yv:[&_svg]:shrink-0 yv:[&_svg:not([class*=size-])]:size-4 yv:cursor-pointer',
        className,
      )}
      {...props}
    />
  );
}

function TabsContent({
  className,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Content>): React.ReactElement {
  return (
    <TabsPrimitive.Content
      data-slot="tabs-content"
      className={cn('yv:flex-1 yv:outline-none yv:overflow-y-auto', className)}
      {...props}
    />
  );
}

export { Tabs, TabsList, TabsTrigger, TabsContent };
