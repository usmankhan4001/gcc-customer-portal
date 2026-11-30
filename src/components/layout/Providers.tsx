'use client';

import React from 'react';
import { Toaster } from '@/components/ui/sonner';
import NativeBridge from '@/components/layout/NativeBridge';
import PostHogInit from '@/components/layout/PostHogInit';
import ServiceWorkerRegistration from '@/components/layout/ServiceWorkerRegistration';

export default function Providers({ children }: { children: React.ReactNode }) {
  return (
    <>
      <PostHogInit />
      <ServiceWorkerRegistration />
      <NativeBridge />
      <Toaster />
      {children}
    </>
  );
}
