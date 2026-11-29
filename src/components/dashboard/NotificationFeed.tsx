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
  const visible = notifications.filter(
    (item) =>
      (item.type === "frq_graded" || item.type === "achievement") &&
      item.readAt === null,
  );

  // The card goes away once it's read, so keyboard focus moves to the next
  // one's X instead of falling back to the top of the page.
  const dismissWithX = (index: number) => {
    const next = visible[index + 1] ?? visible[index - 1];
    void dismiss(visible[index]!.id);
    if (next) {
      requestAnimationFrame(() =>
        document
          .querySelector<HTMLButtonElement>(
            `[data-dismiss-notification="${CSS.escape(next.id)}"]`,
          )
          ?.focus(),
      );
    }
  };

  return (
    <div className="mb-6 flex flex-col gap-3" aria-label="Notifications">
      {visible.map((item, index) => (
        <div key={item.id} className="relative">
          {/* Opening it marks it read too, as before. */}
          <Link
            href={item.href}
            onClick={() => void dismiss(item.id)}
            className="block rounded-lg border border-orange-200 bg-orange-50 p-4 pr-12 hover:bg-orange-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <p className="font-semibold">{item.title}</p>
            <p className="text-sm text-gray-700">{item.body}</p>
          </Link>
          <button
            type="button"
            onClick={() => dismissWithX(index)}
            data-dismiss-notification={item.id}
            aria-label={`Dismiss: ${item.title}`}
            title="Dismiss"
            className="absolute right-2 top-2 rounded-full p-1.5 text-gray-500 hover:bg-orange-200 hover:text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <X className="size-5" aria-hidden="true" />
          </button>
        </div>
      ))}
    </div>
  );
}
