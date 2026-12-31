"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowRight, CornerDownRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAgent } from "@/contexts/agent-context";
import type { AppLink } from "@/lib/chat-links";

interface ReplyActionsProps {
  links: AppLink[];
  followUps: string[];
  onFollowUp?: (question: string) => void;
}

/** Small buttons under a reply: pages it offers and questions to ask next. */
export function ReplyActions({
  links,
  followUps,
  onFollowUp,
}: ReplyActionsProps) {
  const { setOpen } = useAgent();
  const pathname = usePathname();
  const otherPages = links.filter((link) => link.href !== pathname);

  if (otherPages.length === 0 && followUps.length === 0) return null;

  return (
    <div className="mt-2 mb-1 space-y-2">
      {otherPages.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {otherPages.map((link) => (
            <Button
              key={link.href}
              variant="outline"
              size="sm"
              className="h-7 max-w-full gap-1.5 rounded-full border-border bg-transparent px-3 text-xs font-medium"
              onClick={() => setOpen(true)}
              asChild
            >
              <Link href={link.href}>
                <span className="truncate">{link.label}</span>
                <ArrowRight className="!size-3 text-muted-foreground" />
              </Link>
            </Button>
          ))}
        </div>
      )}
      {followUps.length > 0 && (
        <div
          role="group"
          aria-label="Follow-up questions"
          className="flex flex-col items-start gap-1"
        >
          {followUps.map((question) => (
            <button
              key={question}
              type="button"
              onClick={() => onFollowUp?.(question)}
              className="flex max-w-full items-start gap-1.5 rounded-sm py-0.5 text-left text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <CornerDownRight
                aria-hidden="true"
                className="mt-0.5 size-3 shrink-0"
              />
              {question}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
