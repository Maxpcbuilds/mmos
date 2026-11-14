import { MutationCache, QueryClient } from "@tanstack/react-query";
import { ApiError } from "./api";

// Exported so lib/session can wipe it at session boundaries — cached data outlives logout.
export const queryClient: QueryClient = new QueryClient({
  // After any successful save, every cached answer counts as out of date, so the next page you open reloads
  // its data (each save already refreshes the screen you're on). Pages that changed nothing stay instant.
  mutationCache: new MutationCache({
    onSuccess: () => { void queryClient.invalidateQueries({ refetchType: "none" }); },
  }),
  defaultOptions: {
    queries: {
      // Re-opening a page within 30 s shows what was just loaded without asking the server again.
      staleTime: 30_000,
      // A refusal (no access, plan limit, not found…) won't change on a retry: show it at once instead of
      // after three retries (~7 s of spinner). Network hiccups and server errors still get one retry.
      retry: (failures, error) => {
        if (error instanceof ApiError && error.status < 500 && error.status !== 408) return false;
        return failures < 1;
      },
    },
  },
});
