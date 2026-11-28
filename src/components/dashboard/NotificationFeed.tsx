"use client";

import Link from "next/link";
import { X } from "lucide-react";
import { toast } from "sonner";
import type { AppNotification } from "@/types/dashboard";

export default function NotificationFeed({
  notifications,
  markRead,
}: {
  notifications: AppNotification[];
  markRead: (id: string) => Promise<void>;
}) {
  const dismiss = async (id: string) => {
    try {
      await markRead(id);
    } catch {
      toast.error("Couldn't dismiss this notification. Please try again.");
    }
  };
  return (
    <div className="mb-6 flex flex-col gap-3" aria-label="Notifications">
      {notifications
        .filter(
          (item) =>
            (item.type === "frq_graded" || item.type === "achievement") &&
            item.readAt === null,
        )
        .map((item) => (
          <div
            key={item.id}
            className="relative rounded-lg border border-orange-200 bg-orange-50 p-4 pr-12 hover:bg-orange-100"
          >
            <Link
              href={item.href}
              onClick={() => void dismiss(item.id)}
              className="block rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <p className="font-semibold">{item.title}</p>
              <p className="text-sm text-gray-700">{item.body}</p>
            </Link>
            <button
              type="button"
              aria-label={`Dismiss ${item.title} notification`}
              title="Dismiss notification"
              onClick={() => void dismiss(item.id)}
              className="absolute right-2 top-2 rounded-md p-1 text-gray-500 transition-colors hover:bg-orange-200 hover:text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          </div>
        ))}
    </div>
  );
}
