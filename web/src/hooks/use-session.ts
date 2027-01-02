import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { TimePreferences } from "@shared/time";
import { api, ApiError } from "@/lib/api";
import type { CurrentUser, RepoSortPreference, SetupStatus, TimePreferencesView } from "@/lib/types";

export function useSetupStatus() {
  return useQuery({ queryKey: ["setup-status"], queryFn: () => api.get<SetupStatus>("/setup/status"), staleTime: 30_000 });
}

export function useMe() {
  return useQuery({
    queryKey: ["me"],
    queryFn: async () => {
      try {
        return (await api.get<{ user: CurrentUser }>("/me")).user;
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) return null;
        throw err;
      }
    },
    staleTime: 60_000,
    retry: false,
  });
}

const SEEN_VERSION_KEY = ["seen-version"];

/** Last version whose release notes the signed-in user opened, shared across all their devices. */
export function useSeenVersion() {
  return useQuery({
    queryKey: SEEN_VERSION_KEY,
    queryFn: async () => (await api.get<{ version: string | null }>("/me/seen-version")).version,
  });
}

export function useMarkVersionSeen() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (version: string) => api.put<{ version: string }>("/me/seen-version", { version }),
    onMutate: (version) => queryClient.setQueryData(SEEN_VERSION_KEY, version),
    onError: () => queryClient.invalidateQueries({ queryKey: SEEN_VERSION_KEY }),
  });
}

const TIME_PREFERENCES_KEY = ["time-preferences"];

/** The signed-in user's timezone and time display, shared across all their devices. */
export function useTimePreferences(enabled = true) {
  return useQuery({
    queryKey: TIME_PREFERENCES_KEY,
    queryFn: () => api.get<TimePreferencesView>("/me/preferences"),
    enabled,
    staleTime: 5 * 60_000,
  });
}

export function useSaveTimePreferences() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (prefs: Partial<TimePreferences>) => api.put<TimePreferencesView>("/me/preferences", prefs),
    onSuccess: (data) => {
      queryClient.setQueryData(TIME_PREFERENCES_KEY, data);
      // The dashboard buckets days in the chosen timezone.
      void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    },
  });
}

const REPO_SORT_KEY = ["repo-sort"];

/** Whether the signed-in user's Repositories sort is remembered, and the remembered sort. */
export function useRepoSort() {
  return useQuery({ queryKey: REPO_SORT_KEY, queryFn: () => api.get<RepoSortPreference>("/me/repo-sort") });
}

export function useSaveRepoSort() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (pref: Partial<RepoSortPreference>) => api.put<RepoSortPreference>("/me/repo-sort", pref),
    // Quick changes are sent one after the other, so the last one wins.
    scope: { id: "repo-sort" },
    onMutate: async (pref) => {
      await queryClient.cancelQueries({ queryKey: REPO_SORT_KEY });
      queryClient.setQueryData<RepoSortPreference>(REPO_SORT_KEY, (old) => old && { ...old, ...pref });
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: REPO_SORT_KEY }),
  });
}
