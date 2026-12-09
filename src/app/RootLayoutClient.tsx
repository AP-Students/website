"use client";

import { UserProvider } from "@/components/hooks/UserContext";
import CookieBanner from "@/components/global/CookieBanner";
import React from "react";
import { ThemeProvider } from "next-themes";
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
    // Light unless the visitor picks dark with the toggle in the navbar.
    <ThemeProvider
      attribute="class"
      defaultTheme="light"
      disableTransitionOnChange
    >
      <UserProvider>
        <VisitTracker />
        {children}
        <LiveNotificationBanner />
        <CookieBannerProvider>
          <CookieBanner />
          <ReportErrorButton />
        </CookieBannerProvider>
      </UserProvider>
    </ThemeProvider>
  );
}
