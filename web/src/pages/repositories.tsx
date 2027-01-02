import type { RepoSort } from "@shared/repo-sort";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowDownUp,
  BookMarked,
  ChevronDown,
  Copy,
  EyeOff,
  Filter,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  Search,
  Star,
  X,
  Zap,
} from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { AddRepositoriesDialog } from "@/components/repos/add-repositories-dialog";
import { StargazersDialog } from "@/components/repos/stargazers-dialog";
import { ConfirmDialog, EmptyState, ErrorNote, HookBadge, PageHeader, Spinner } from "@/components/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useRepoSort, useSaveRepoSort } from "@/hooks/use-session";
import { api, errorMessage } from "@/lib/api";
import {
  HIDE_OPTIONS,
  MODE_FILTER_OPTIONS,
  NO_HIDDEN_KINDS,
  SORT_OPTIONS,
  STATUS_FILTER_OPTIONS,
  assignedChannels,
  hiddenCount,
  isVisible,
  matchesChannel,
  matchesMode,
  matchesQuery,
  matchesStatus,
  sortRepos,
  type ChannelFilter,
  type HiddenKinds,
  type ModeFilter,
  type StatusFilter,
} from "@/lib/repo-filters";
import type {
  BulkMonitoringResult,
  ChannelSummary,
  PingResult,
  Repo,
  RepoMode,
  ReposResponse,
  SyncSummary,
} from "@/lib/types";
import { cn, formatNumber, timeAgo } from "@/lib/utils";

const MODES: { value: RepoMode; label: string }[] = [
  { value: "webhook", label: "Webhook" },
  { value: "polling", label: "Polling" },
  { value: "both", label: "Both" },
];

function useRepoMutations() {
  const queryClient = useQueryClient();
  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ["repos"] });
    void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
  };

  const update = useMutation({
    mutationFn: ({ id, ...patch }: { id: number; monitored?: boolean; mode?: RepoMode }) =>
      api.patch<Repo>(`/repos/${id}`, patch),
    onSuccess: (repo, { monitored }) => {
      if (repo?.hookStatus === "error" && repo.hookError) toast.warning(`${repo.fullName}: ${repo.hookError}`);
      else if (monitored === false) toast.success(`Stopped monitoring ${repo?.fullName ?? "repository"}`);
      else toast.success(`${repo?.fullName ?? "Repository"} updated`);
      invalidate();
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  const setChannels = useMutation({
    mutationFn: ({ id, channelIds }: { id: number; channelIds: number[] }) =>
      api.put(`/repos/${id}/channels`, { channelIds }),
    onSuccess: invalidate,
    onError: (err) => toast.error(errorMessage(err)),
  });

  const ping = useMutation({
    mutationFn: (repo: Repo) => api.post<PingResult>(`/repos/${repo.id}/ping`),
    onMutate: (repo) => {
      toast.loading(`Waiting for GitHub to deliver a ping to ${repo.fullName}...`, { id: `ping-${repo.id}` });
    },
    onSuccess: (result, repo) => {
      const id = `ping-${repo.id}`;
      if (result.ok) toast.success(`${repo.fullName}: ${result.message}`, { id });
      else toast.error(`${repo.fullName}: ${result.message}`, { id, duration: 20_000 });
      invalidate();
    },
    onError: (err, repo) => toast.error(errorMessage(err), { id: `ping-${repo.id}` }),
  });

  const sync = useMutation({
    mutationFn: () => api.post<SyncSummary>("/repos/sync"),
    onSuccess: (s) => {
      const parts = [`${s.repos} repositories`];
      if (s.added) parts.push(`${s.added} new`);
      if (s.hooksCreated) parts.push(`${s.hooksCreated} webhooks created`);
      if (s.hooksRepaired) parts.push(`${s.hooksRepaired} repaired`);
      if (s.hooksDeleted) parts.push(`${s.hooksDeleted} removed`);
      if (s.reconciledEvents) {
        parts.push(`${s.reconciledEvents} missed ${s.reconciledEvents === 1 ? "star change" : "star changes"} found`);
      }
      toast.success(`Sync complete: ${parts.join(", ")}`);
      if (s.hookErrors) toast.warning(`${s.hookErrors} webhooks have problems`);
      invalidate();
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  const bulk = useMutation({
    mutationFn: (body: { monitored: boolean; repoIds?: number[]; mode?: RepoMode }) =>
      api.post<BulkMonitoringResult>("/repos/bulk", body),
    onSuccess: (result, { monitored }) => {
      const verb = monitored ? "Now monitoring" : "Stopped monitoring";
      const hooks = result.hooksPending
        ? ` ${monitored ? "Creating" : "Removing"} webhooks in the background.`
        : "";
      toast.success(`${verb} ${result.updated} ${result.updated === 1 ? "repository" : "repositories"}.${hooks}`);
      invalidate();
      // Webhook statuses change in the background, refresh again shortly.
      setTimeout(invalidate, 5_000);
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  return { update, setChannels, ping, sync, bulk };
}

/** A table column title that opens a menu of filters for that column. */
function FilterHead({
  label,
  active,
  className,
  children,
}: {
  label: string;
  active: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <TableHead className={className}>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className={cn(
              "-mx-1.5 inline-flex items-center gap-1 rounded px-1.5 py-1 uppercase",
              "hover:bg-muted hover:text-foreground data-[state=open]:bg-muted",
              active && "text-foreground",
            )}
          >
            {label}
            {active ? <Filter className="size-3 fill-current" /> : <ChevronDown className="size-3 opacity-50" />}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-48">
          {children}
        </DropdownMenuContent>
      </DropdownMenu>
    </TableHead>
  );
}

/** Single choice menu items, checked on the current value. */
function ChoiceItems<T extends string | number>({
  options,
  value,
  onChange,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  return options.map((o) => (
    <DropdownMenuCheckboxItem key={o.value} checked={value === o.value} onCheckedChange={() => onChange(o.value)}>
      {o.label}
    </DropdownMenuCheckboxItem>
  ));
}

function ChannelPicker({
  repo,
  channels,
  onChange,
}: {
  repo: Repo;
  channels: ChannelSummary[];
  onChange: (ids: number[]) => void;
}) {
  const global = channels.filter((c) => c.allRepos);
  const scoped = channels.filter((c) => !c.allRepos);
  const assigned = assignedChannels(repo, channels);

  if (channels.length === 0) {
    return (
      <Link to="/channels" className="text-xs text-muted-foreground hover:underline">
        Add a channel
      </Link>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" className="max-w-48 justify-between">
          <span className="truncate">
            {assigned.length === 0 ? "None" : assigned.map((c) => c.name).join(", ")}
          </span>
          <ChevronDown className="opacity-50" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-60">
        {global.length > 0 && (
          <>
            <DropdownMenuLabel className="text-xs text-muted-foreground">All repositories</DropdownMenuLabel>
            {global.map((c) => (
              <DropdownMenuCheckboxItem key={c.id} checked disabled>
                {c.name}
              </DropdownMenuCheckboxItem>
            ))}
          </>
        )}
        {scoped.length > 0 && (
          <>
            {global.length > 0 && <DropdownMenuSeparator />}
            <DropdownMenuLabel className="text-xs text-muted-foreground">Selected repositories</DropdownMenuLabel>
            {scoped.map((c) => {
              const checked = repo.channelIds.includes(c.id);
              return (
                <DropdownMenuCheckboxItem
                  key={c.id}
                  checked={checked}
                  onSelect={(e) => e.preventDefault()}
                  onCheckedChange={(value) =>
                    onChange(value ? [...repo.channelIds, c.id] : repo.channelIds.filter((id) => id !== c.id))
                  }
                >
                  {c.name}
                  {!c.enabled && <span className="ml-auto text-xs text-muted-foreground">off</span>}
                </DropdownMenuCheckboxItem>
              );
            })}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function WebhookCell({ repo, pinging, onPing }: { repo: Repo; pinging: boolean; onPing: () => void }) {
  if (!repo.monitored) {
    if (repo.hookStatus !== "error") return <span className="text-xs text-muted-foreground">Off</span>;
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <Badge variant="destructive" className="cursor-help">
            Not removed
          </Badge>
        </TooltipTrigger>
        <TooltipContent>
          The webhook is still on GitHub. The next sync retries. {repo.hookError}
        </TooltipContent>
      </Tooltip>
    );
  }
  if (repo.mode === "polling") {
    return (
      <span className="text-xs text-muted-foreground">
        Polled {repo.lastPolledAt ? timeAgo(repo.lastPolledAt) : "soon"}
      </span>
    );
  }
  const lastDelivery = repo.lastDeliveryAt
    ? `Last delivery from GitHub ${timeAgo(repo.lastDeliveryAt)}.`
    : "No delivery from GitHub received yet.";
  return (
    <div className="flex items-center gap-1.5">
      <Tooltip>
        <TooltipTrigger asChild>
          <span className="cursor-help">
            <HookBadge status={repo.hookStatus} />
          </span>
        </TooltipTrigger>
        <TooltipContent>
          {repo.hookError && <p className="mb-1">{repo.hookError}</p>}
          <p className={repo.hookError ? "opacity-80" : undefined}>{lastDelivery}</p>
        </TooltipContent>
      </Tooltip>
      {repo.hookId && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon-sm" onClick={onPing} disabled={pinging} aria-label="Send test ping">
              {pinging ? <Spinner className="size-3.5" /> : <Zap className="size-3.5" />}
            </Button>
          </TooltipTrigger>
          <TooltipContent>Ask GitHub to send a ping and check it arrives</TooltipContent>
        </Tooltip>
      )}
    </div>
  );
}

function ImportNote({ repo }: { repo: Repo }) {
  if (!repo.monitored || repo.backfilledAt) return null;
  if (repo.importing) {
    return (
      <Badge variant="secondary">
        <Loader2 className="animate-spin" />
        Importing stargazers
      </Badge>
    );
  }
  if (repo.backfillError) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <Badge variant="destructive" className="cursor-help">
            Import failed
          </Badge>
        </TooltipTrigger>
        <TooltipContent>
          <p>Stargazer import failed and retries on the next sync.</p>
          <p className="mt-1 opacity-80">{repo.backfillError}</p>
        </TooltipContent>
      </Tooltip>
    );
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Badge variant="outline" className="cursor-help">
          Import queued
        </Badge>
      </TooltipTrigger>
      <TooltipContent>The stargazer import starts shortly, or on the next sync.</TooltipContent>
    </Tooltip>
  );
}

function RepoRow({
  repo,
  channels,
  mutations,
  onShowStargazers,
}: {
  repo: Repo;
  channels: ChannelSummary[];
  mutations: ReturnType<typeof useRepoMutations>;
  onShowStargazers: () => void;
}) {
  const busy = mutations.update.isPending && mutations.update.variables?.id === repo.id;
  return (
    <TableRow>
      <TableCell className="max-w-80 pl-4">
        <div className="flex items-center gap-2">
          <a href={repo.htmlUrl} target="_blank" rel="noreferrer" className="truncate font-medium hover:underline">
            {repo.fullName}
          </a>
          {repo.private && (
            <Badge variant="outline">
              <Lock />
              Private
            </Badge>
          )}
          {repo.fork && <Badge variant="outline">Fork</Badge>}
          {repo.archived && <Badge variant="outline">Archived</Badge>}
          <ImportNote repo={repo} />
        </div>
        {repo.description && <p className="mt-0.5 truncate text-xs text-muted-foreground">{repo.description}</p>}
      </TableCell>
      <TableCell className="tabular-nums">
        <button
          type="button"
          onClick={onShowStargazers}
          title="Show stargazers"
          className="inline-flex items-center gap-1 rounded px-1 py-0.5 hover:bg-muted"
        >
          <Star className="size-3.5 fill-star text-star" />
          {formatNumber(repo.starCount)}
        </button>
      </TableCell>
      <TableCell>
        <Select
          value={repo.mode}
          disabled={busy || !repo.monitored}
          onValueChange={(mode) => mutations.update.mutate({ id: repo.id, mode: mode as RepoMode })}
        >
          <SelectTrigger className="h-8 w-28">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {MODES.map((m) => (
              <SelectItem key={m.value} value={m.value}>
                {m.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </TableCell>
      <TableCell>
        <WebhookCell
          repo={repo}
          pinging={mutations.ping.isPending && mutations.ping.variables?.id === repo.id}
          onPing={() => mutations.ping.mutate(repo)}
        />
      </TableCell>
      <TableCell>
        <ChannelPicker
          repo={repo}
          channels={channels}
          onChange={(channelIds) => mutations.setChannels.mutate({ id: repo.id, channelIds })}
        />
      </TableCell>
      <TableCell className="pr-4 text-right">
        {repo.monitored && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                disabled={busy}
                onClick={() => mutations.update.mutate({ id: repo.id, monitored: false })}
                aria-label={`Stop monitoring ${repo.fullName}`}
              >
                {busy ? <Spinner /> : <EyeOff />}
              </Button>
            </TooltipTrigger>
            <TooltipContent>Stop monitoring and remove the webhook</TooltipContent>
          </Tooltip>
        )}
      </TableCell>
    </TableRow>
  );
}

export function RepositoriesPage() {
  const { data, isPending: reposPending, error } = useQuery({
    queryKey: ["repos"],
    queryFn: () => api.get<ReposResponse>("/repos"),
    // Poll faster while stargazer imports are queued or running.
    refetchInterval: (q) =>
      q.state.data?.repos.some((r) => r.monitored && !r.backfilledAt && !r.backfillError) ? 3_000 : 20_000,
  });
  const mutations = useRepoMutations();
  const { data: savedSort, isPending: sortPending } = useRepoSort();
  const saveSort = useSaveRepoSort();
  const isPending = reposPending || sortPending;
  const [query, setQuery] = useState("");
  const [modeFilter, setModeFilter] = useState<ModeFilter>("all");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [pickedSort, setPickedSort] = useState<RepoSort | null>(null);
  const sort = pickedSort ?? savedSort?.sort ?? "name";
  const [channelFilter, setChannelFilter] = useState<ChannelFilter>("all");
  const [hidden, setHidden] = useState<HiddenKinds>(NO_HIDDEN_KINDS);
  const [adding, setAdding] = useState(false);
  const [confirmStopAll, setConfirmStopAll] = useState(false);
  const [stargazersRepo, setStargazersRepo] = useState<Repo | null>(null);

  // Repos with a webhook that failed to be removed stay listed until it is gone.
  const tracked = useMemo(
    () => (data?.repos ?? []).filter((r) => r.monitored || r.hookStatus === "error"),
    [data],
  );
  const candidates = useMemo(() => (data?.repos ?? []).filter((r) => !r.monitored), [data]);

  const repos = useMemo(() => {
    const channels = data?.channels ?? [];
    const shown = tracked.filter(
      (r) =>
        matchesQuery(r, query) &&
        matchesMode(r, modeFilter) &&
        matchesStatus(r, status) &&
        matchesChannel(r, channelFilter, channels) &&
        isVisible(r, hidden),
    );
    return sortRepos(shown, sort);
  }, [tracked, data, query, modeFilter, status, channelFilter, hidden, sort]);

  const filtered =
    query.trim() !== "" ||
    modeFilter !== "all" ||
    status !== "all" ||
    channelFilter !== "all" ||
    hiddenCount(hidden) > 0;
  const customized = filtered || sort !== "name";
  const monitoredShown = repos.filter((r) => r.monitored);

  function setSort(next: RepoSort) {
    setPickedSort(next);
    if (savedSort?.remember) saveSort.mutate({ sort: next }, { onError: (err) => toast.error(errorMessage(err)) });
  }

  function clearFilters() {
    setQuery("");
    setModeFilter("all");
    setStatus("all");
    setChannelFilter("all");
    setHidden(NO_HIDDEN_KINDS);
    setSort("name");
  }

  const clearButton = (
    <Button variant="ghost" onClick={clearFilters}>
      <X />
      Clear
    </Button>
  );

  function addRepos(repoIds: number[], mode: RepoMode) {
    mutations.bulk.mutate({ monitored: true, repoIds, mode }, { onSuccess: () => setAdding(false) });
  }

  function stopAll() {
    mutations.bulk.mutate(
      { monitored: false, repoIds: filtered ? repos.map((r) => r.id) : undefined },
      { onSettled: () => setConfirmStopAll(false) },
    );
  }

  const syncButton = (
    <Button
      variant="outline"
      onClick={() => mutations.sync.mutate()}
      disabled={mutations.sync.isPending || !data?.hasToken}
    >
      {mutations.sync.isPending ? <Spinner /> : <RefreshCw />}
      Sync webhooks
    </Button>
  );

  const addButton = (
    <Button onClick={() => setAdding(true)} disabled={!data?.hasToken}>
      <Plus />
      Add repositories
    </Button>
  );

  const headerActions = (
    <>
      {monitoredShown.length > 0 && (
        <Button variant="outline" onClick={() => setConfirmStopAll(true)}>
          <EyeOff />
          {filtered ? "Stop listed" : "Stop all"}
        </Button>
      )}
      {syncButton}
      {addButton}
    </>
  );

  return (
    <>
      <PageHeader
        title="Repositories"
        description={data?.lastSyncAt ? `Last synced ${timeAgo(data.lastSyncAt)}` : undefined}
        actions={headerActions}
      />

      {error && <ErrorNote>{error.message}</ErrorNote>}
      {data?.lastSyncError && (
        <div className="mb-4">
          <ErrorNote>Last sync failed: {data.lastSyncError}</ErrorNote>
        </div>
      )}

      {data && (
        <div className="mb-4 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span>Webhook URL:</span>
          <code className="rounded bg-muted px-1.5 py-0.5 font-mono break-all">{data.webhookUrl}</code>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Copy webhook URL"
            onClick={() => {
              void navigator.clipboard.writeText(data.webhookUrl);
              toast.success("Webhook URL copied");
            }}
          >
            <Copy className="size-3.5" />
          </Button>
        </div>
      )}

      <Card className="py-0">
        {!isPending && tracked.length > 0 && (
          <div className="flex flex-col gap-2 border-b p-4 sm:flex-row sm:items-center">
            <div className="relative flex-1">
              <Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                placeholder="Filter repositories"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="pl-9"
              />
            </div>
            <Select value={modeFilter} onValueChange={(v) => setModeFilter(v as ModeFilter)}>
              <SelectTrigger className="w-full sm:w-32" aria-label="Mode">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {MODE_FILTER_OPTIONS.map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={status} onValueChange={(v) => setStatus(v as StatusFilter)}>
              <SelectTrigger className="w-full sm:w-40" aria-label="Status">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {STATUS_FILTER_OPTIONS.map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={sort} onValueChange={(v) => setSort(v as RepoSort)}>
              <SelectTrigger className="w-full sm:w-40" aria-label="Sort">
                <span className="flex min-w-0 items-center gap-2">
                  <ArrowDownUp className="size-4 text-muted-foreground" />
                  <SelectValue />
                </span>
              </SelectTrigger>
              <SelectContent>
                {SORT_OPTIONS.map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {customized && clearButton}
          </div>
        )}
        <CardContent className="px-0">
          {isPending ? (
            <div className="flex flex-col gap-3 p-4">
              {Array.from({ length: 5 }).map((_, i) => (
                <Skeleton key={i} className="h-10" />
              ))}
            </div>
          ) : !data?.hasToken ? (
            <EmptyState
              icon={BookMarked}
              title="Connect GitHub first"
              description="Add a personal access token with public_repo (or repo) and admin:repo_hook scopes."
              action={
                <Button asChild>
                  <Link to="/settings">Open settings</Link>
                </Button>
              }
            />
          ) : data.repos.length === 0 ? (
            <EmptyState
              icon={BookMarked}
              title="No repositories yet"
              description="Run a sync to import the repositories you own."
              action={syncButton}
            />
          ) : tracked.length === 0 ? (
            <EmptyState
              icon={Star}
              title="No monitored repositories"
              description={`Pick which of your ${data.repos.length} repositories to watch for stars.`}
              action={addButton}
            />
          ) : repos.length === 0 ? (
            <EmptyState
              icon={Search}
              title="No matching repositories"
              description="Try a different filter."
              action={clearButton}
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <FilterHead label="Repository" active={hiddenCount(hidden) > 0 || sort === "updated"} className="pl-4">
                    <ChoiceItems
                      options={[
                        { value: "name", label: "Sort by name" },
                        { value: "updated", label: "Sort by last updated" },
                      ]}
                      value={sort}
                      onChange={setSort}
                    />
                    <DropdownMenuSeparator />
                    {HIDE_OPTIONS.map((o) => (
                      <DropdownMenuCheckboxItem
                        key={o.key}
                        checked={hidden[o.key]}
                        onSelect={(e) => e.preventDefault()}
                        onCheckedChange={(value) => setHidden((prev) => ({ ...prev, [o.key]: value === true }))}
                      >
                        {o.label}
                      </DropdownMenuCheckboxItem>
                    ))}
                  </FilterHead>
                  <FilterHead label="Stars" active={sort.startsWith("stars")}>
                    <ChoiceItems
                      options={SORT_OPTIONS.filter((o) => o.value.startsWith("stars"))}
                      value={sort}
                      onChange={setSort}
                    />
                  </FilterHead>
                  <FilterHead label="Mode" active={modeFilter !== "all"}>
                    <ChoiceItems options={MODE_FILTER_OPTIONS} value={modeFilter} onChange={setModeFilter} />
                  </FilterHead>
                  <FilterHead label="Webhook" active={status !== "all"}>
                    <ChoiceItems options={STATUS_FILTER_OPTIONS} value={status} onChange={setStatus} />
                  </FilterHead>
                  <FilterHead label="Channels" active={channelFilter !== "all"}>
                    <ChoiceItems
                      options={[
                        { value: "all", label: "All channels" },
                        { value: "none", label: "No channel" },
                        ...data.channels.map((c) => ({ value: c.id, label: c.name })),
                      ]}
                      value={channelFilter}
                      onChange={setChannelFilter}
                    />
                  </FilterHead>
                  <TableHead className="pr-4">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {repos.map((repo) => (
                  <RepoRow
                    key={repo.id}
                    repo={repo}
                    channels={data.channels}
                    mutations={mutations}
                    onShowStargazers={() => setStargazersRepo(repo)}
                  />
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <AddRepositoriesDialog
        open={adding}
        repos={candidates}
        pending={mutations.bulk.isPending}
        onClose={() => setAdding(false)}
        onSubmit={addRepos}
      />
      <StargazersDialog repo={stargazersRepo} onClose={() => setStargazersRepo(null)} />
      <ConfirmDialog
        open={confirmStopAll}
        onOpenChange={setConfirmStopAll}
        title="Stop monitoring?"
        description={
          `Stop monitoring ${monitoredShown.length} ${filtered ? "listed " : ""}` +
          `${monitoredShown.length === 1 ? "repository" : "repositories"} and remove their webhooks from GitHub.`
        }
        confirmLabel="Stop monitoring"
        destructive
        pending={mutations.bulk.isPending}
        onConfirm={stopAll}
      />
    </>
  );
}
