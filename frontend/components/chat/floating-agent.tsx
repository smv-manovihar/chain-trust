"use client";

import { Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AgentChat } from "./agent-chat";
import { motion, AnimatePresence } from "framer-motion";
import { cn } from "@/lib/utils";
import { useAuth } from "@/hooks/use-auth";
import { usePathname, useSearchParams } from "next/navigation";

import { useAgent } from "@/contexts/agent-context";

export function FloatingAgent() {
  const { isOpen, setOpen } = useAgent();
  const { user, isAuthenticated } = useAuth();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  // Don't show if not logged in or on dedicated agent pages
  if (!isAuthenticated || !user || pathname.includes("/agent")) {
    return null;
  }

  const currentContext = {
    route: pathname,
    params: Object.fromEntries(searchParams.entries()),
  };

  return (
    <div className="fixed bottom-4 right-4 sm:bottom-6 sm:right-6 z-[100] flex flex-col items-end gap-2 sm:gap-4">
      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{
              opacity: 0,
              scale: 0.95,
              y: 20,
              transformOrigin: "bottom right",
            }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 20 }}
            transition={{ type: "spring", damping: 25, stiffness: 400 }}
            className="w-[calc(100vw-2rem)] sm:w-[400px] h-[75vh] sm:h-[600px] max-h-[800px] shadow-2xl rounded-2xl sm:rounded-3xl overflow-hidden border bg-background/80 backdrop-blur-2xl"
          >
            <AgentChat compact={true} currentContext={currentContext} />
          </motion.div>
        )}
      </AnimatePresence>

      <Button
        size="icon"
        onClick={() => setOpen(!isOpen)}
        aria-label={isOpen ? "Close AI assistant" : "Open AI assistant"}
        className={cn(
          "w-12 h-12 sm:w-14 sm:h-14 rounded-full shadow-2xl transition-all duration-300 transform hover:scale-110 active:scale-95 group",
          isOpen
            ? "bg-secondary text-secondary-foreground hover:bg-secondary/80"
            : "bg-primary text-primary-foreground",
        )}
      >
        {/* Both icons turn the same way: clockwise to open, back again to close */}
        <span className="relative flex h-6 w-6 items-center justify-center">
          <Sparkles
            aria-hidden="true"
            className={cn(
              "absolute transition-[transform,opacity] duration-300 ease-out motion-reduce:transition-none",
              isOpen
                ? "rotate-90 scale-50 opacity-0"
                : "rotate-0 scale-100 opacity-100",
            )}
          />
          <X
            aria-hidden="true"
            className={cn(
              "absolute transition-[transform,opacity] duration-300 ease-out motion-reduce:transition-none",
              isOpen
                ? "rotate-0 scale-100 opacity-100"
                : "-rotate-90 scale-50 opacity-0",
            )}
          />
        </span>
      </Button>
    </div>
  );
}
