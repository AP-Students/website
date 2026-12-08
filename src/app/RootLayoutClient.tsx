"use client";

import { UserProvider } from "@/components/hooks/UserContext";
import CookieBanner from "@/components/global/CookieBanner";
import React from "react";
import ReportErrorButton from "@/components/global/ReportErrorButton";
import { CookieBannerProvider } from "@/components/global/CookieBannerContext";
import LiveNotificationBanner from "@/components/global/LiveNotificationBanner";
import VisitTracker from "@/components/analytics/VisitTracker";

export default function RootLayoutClient({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <UserProvider>
      <VisitTracker />
      {children}
      <LiveNotificationBanner />
      <CookieBannerProvider>
        <CookieBanner />
        <ReportErrorButton />
      </CookieBannerProvider>
    </UserProvider>
  );
}
