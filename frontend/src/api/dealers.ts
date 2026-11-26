import { api } from "./client";
import type {
  Dealer,
  DealerCreate,
  DealerUpdate,
  Discovery,
  DiscoveryJob,
  DiscoveryRunStatus,
  SiteCompatibilityReport,
  SyncCancel,
  SyncJob,
  SyncJobStatus,
  SyncRun, RunWithDealer } from "../types";

const DISCOVERY_POLL_MS = 2000;
/** Discovery server budget is 300s; allow headroom for queue + finalize. */
const DISCOVERY_GIVE_UP_MS = 600_000;

export interface DiscoveryProgress {
  runId: number;
  status: string;
  phase: string | null;
  phasesDone: number;
  phasesTotal: number;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Fleet-wide site compatibility: which dealer websites the engine can scrape,
 * and which need chargeable custom development.
 */
export async function getCompatibilityReport(
  billableOnly = false,
): Promise<SiteCompatibilityReport> {
  const { data } = await api.get<SiteCompatibilityReport>('/api/dealers/compatibility', {
    params: billableOnly ? { billable_only: true } : undefined,
  });
  return data;
}

/**
 * Auto-derive a scrape_config from just the dealer's website URL.
 *
 * Dispatches a background discovery job (POST /discover) and polls
 * GET /discover/runs/{run_id} until completion. Supports cancellation
 * and phase-by-phase progress — no blocking ?sync=true call.
 */
export async function discoverConfig(
  base_url: string,
  onProgress?: (progress: DiscoveryProgress) => void,
): Promise<Discovery> {
  const { data: job } = await api.post<DiscoveryJob>("/api/dealers/discover", {
    base_url,
  });

  const runId = job.run_id;
  const terminal = new Set(["completed", "failed", "cancelled"]);
  const started = Date.now();

  while (true) {
    const { data: status } = await api.get<DiscoveryRunStatus>(
      `/api/dealers/discover/runs/${runId}`,
    );

    onProgress?.({
      runId,
      status: status.status,
      phase: status.phase,
      phasesDone: status.phases_done,
      phasesTotal: status.phases_total,
    });

    if (terminal.has(status.status)) {
      const { data: final } = await api.get<DiscoveryRunStatus>(
        `/api/dealers/discover/runs/${runId}`,
        { params: { include_report: true } },
      );
      if (final.status === "cancelled" && !final.result) {
        throw new Error("Discovery was cancelled");
      }
      if (final.result) {
        return {
          ...final.result,
          run_id: runId,
          report_available: final.report != null,
          report: final.report ?? undefined,
        };
      }
      throw new Error(final.error || `Discovery ${final.status}`);
    }

    if (Date.now() - started > DISCOVERY_GIVE_UP_MS) {
      throw new Error("Discovery timed out waiting for completion");
    }

    await sleep(DISCOVERY_POLL_MS);
  }
}

/** Ask a running discovery job to stop cooperatively. */
export async function cancelDiscoveryRun(runId: number, jobId?: string) {
  const { data } = await api.post<{ status: string; detail: string }>(
    `/api/dealers/discover/runs/${runId}/cancel`,
    null,
    { params: jobId ? { job_id: jobId } : undefined },
  );
  return data;
}

/** Where each dealership stands in today's sync. Buckets never overlap. */
export interface TodaySyncCounts {
  /** A scrape is in progress right now. */
  running: number;
  /** Active, not synced yet today, not running: still waiting. */
  pending: number;
  /** Synced today and it succeeded. */
  done: number;
  /** Synced today, the run failed, and the dealer holds no vehicles. */
  failed: number;
  /** Synced today, the run failed, but its saved vehicles remain. */
  failed_with_data: number;
  /** Synced today and the scrape came back incomplete (not trusted). */
  incomplete: number;
  /** All three failure buckets together: what the bar's single "Failed" button counts. */
  failed_all: number;
}

export type TodaySyncBucket = keyof TodaySyncCounts;

export async function getTodaySyncCounts(): Promise<TodaySyncCounts> {
  const { data } = await api.get<TodaySyncCounts>('/api/dealers/sync-today');
  return data;
}

export interface DealerListParams {
  active?: boolean;
  provider?: string;
  q?: string;
  ids?: string;
  /** failed | failed_with_data | incomplete | success | never | no_vehicles */
  sync_status?: string;
  /** running | pending | done | failed_all (or a single failure bucket) — where the dealer stands in today's sync */
  today_sync?: TodaySyncBucket;
  added_within_days?: number;
  sort?: string;
  order?: 'asc' | 'desc';
  limit?: number;
  offset?: number;
}

/** One page of dealers plus how many match in total. */
export async function listDealersPage(params: DealerListParams): Promise<{ items: Dealer[]; total: number }> {
  const res = await api.get<Dealer[]>('/api/dealers', { params });
  return { items: res.data, total: Number(res.headers['x-total-count'] ?? res.data.length) };
}

export interface DealerMatch {
  id: number;
  name: string;
  base_url: string;
}

/** The dealer already using this website, if any. */
export async function lookupWebsite(url: string, excludeId?: number): Promise<DealerMatch | null> {
  const { data } = await api.get<DealerMatch | null>('/api/dealers/lookup', {
    params: { url, exclude_id: excludeId },
  });
  return data;
}

/** A proven dealer whose settings a new dealer on this provider can reuse. */
export async function getProviderTemplate(provider: string): Promise<Dealer | null> {
  const { data } = await api.get<Dealer | null>('/api/dealers/template', { params: { provider } });
  return data;
}

export interface RecentRunParams {
  limit?: number;
  offset?: number;
  status?: string;
  dealer_id?: number;
  q?: string;
}

export async function listRecentRuns(
  params: RecentRunParams,
): Promise<{ runs: RunWithDealer[]; total: number }> {
  const res = await api.get<RunWithDealer[]>('/api/dealers/runs', { params });
  return { runs: res.data, total: Number(res.headers['x-total-count'] ?? res.data.length) };
}

export interface RunStats {
  sampled: number;
  running: number;
  completed: number;
  failed: number;
  success_rate: number;
  avg_duration_seconds: number;
}

export async function getRunStats(): Promise<RunStats> {
  const { data } = await api.get<RunStats>('/api/dealers/runs/stats');
  return data;
}

/** Each listed dealer's newest run statuses, keyed by dealer id. */
export async function getLatestRunStatuses(ids: number[]): Promise<Record<string, string[]>> {
  const { data } = await api.get<Record<string, string[]>>('/api/dealers/runs/latest-statuses', {
    params: { ids: ids.join(',') },
  });
  return data;
}

export interface SyncAllResult {
  queued: number;
  already_running: number;
  skipped_no_settings: number;
}

export async function syncAllDealers(): Promise<SyncAllResult> {
  const { data } = await api.post<SyncAllResult>('/api/dealers/sync-all');
  return data;
}

export async function listDealers(
  params?: DealerListParams,
): Promise<Dealer[]> {
  const { data } = await api.get<Dealer[]>("/api/dealers", { params });
  return data;
}

export async function getDealer(id: number): Promise<Dealer> {
  const { data } = await api.get<Dealer>(`/api/dealers/${id}`);
  return data;
}

export async function createDealer(payload: DealerCreate): Promise<Dealer> {
  const { data } = await api.post<Dealer>("/api/dealers", payload);
  return data;
}

export async function updateDealer(
  id: number,
  payload: DealerUpdate,
): Promise<Dealer> {
  const { data } = await api.patch<Dealer>(`/api/dealers/${id}`, payload);
  return data;
}

/**
 * Delete a dealership.
 * Without `purge` the API returns 409 when the dealer still holds inventory —
 * history is meant to be retained, so removal must be deliberate.
 * `purge: true` also deletes its vehicles, price history, audit logs and runs.
 */
export async function deleteDealer(id: number, purge = false): Promise<void> {
  await api.delete(`/api/dealers/${id}`, {
    params: purge ? { purge: true } : undefined,
  });
}

export async function activateDealer(id: number): Promise<Dealer> {
  const { data } = await api.post<Dealer>(`/api/dealers/${id}/activate`);
  return data;
}

export async function deactivateDealer(id: number): Promise<Dealer> {
  const { data } = await api.post<Dealer>(`/api/dealers/${id}/deactivate`);
  return data;
}

export async function syncDealer(id: number): Promise<SyncJob> {
  const { data } = await api.post<SyncJob>(`/api/dealers/${id}/sync`);
  return data;
}

/** Ask a running scrape to stop. Cooperative: it stops at its next checkpoint
 *  and keeps whatever it already scraped. */
export async function cancelSync(
  id: number,
  jobId?: string,
): Promise<SyncCancel> {
  const { data } = await api.post<SyncCancel>(
    `/api/dealers/${id}/sync/cancel`,
    null,
    {
      params: jobId ? { job_id: jobId } : undefined,
    },
  );
  return data;
}

export async function getSyncJobStatus(
  id: number,
  jobId: string,
): Promise<SyncJobStatus> {
  const { data } = await api.get<SyncJobStatus>(
    `/api/dealers/${id}/sync/${jobId}`,
  );
  return data;
}

/** Live sync state without a job id — survives a page reload mid-sync. */
export async function getCurrentSyncStatus(id: number): Promise<SyncJobStatus> {
  const { data } = await api.get<SyncJobStatus>(
    `/api/dealers/${id}/sync/current`,
  );
  return data;
}

export async function listDealerRuns(
  id: number,
  limit = 20,
): Promise<SyncRun[]> {
  const { data } = await api.get<SyncRun[]>(`/api/dealers/${id}/runs`, {
    params: { limit },
  });
  return data;
}

export async function listProviders(): Promise<string[]> {
  const { data } = await api.get<string[]>("/api/dealers/providers/list");
  return data;
}

/** Developer view: why a dealer is failing. One group per dealer. */
export type ProblemGroup = 'proxy' | 'site' | 'config' | 'no_vehicles' | 'incomplete' | 'other';

export const PROBLEM_GROUP_LABEL: Record<ProblemGroup, string> = {
  proxy: 'Proxy failed',
  site: "Site blocked / won't open",
  config: 'Config problem',
  no_vehicles: 'No vehicles',
  incomplete: 'Incomplete',
  other: 'Other',
};

export interface DealerProblem {
  id: number;
  name: string;
  base_url: string;
  website_provider: string | null;
  adapter_mode: string;
  active: boolean;
  inventory_count: number;
  last_synced_at: string | null;
  last_sync_status: string | null;
  group: ProblemGroup;
  last_error: string | null;
  last_error_label: string | null;
  last_error_hint: string | null;
}

export interface ProblemsResult {
  /** Every group's size over all matching dealers, whichever group is selected. */
  counts: Record<ProblemGroup, number>;
  total: number;
  items: DealerProblem[];
}

export async function listProblems(params: {
  group?: ProblemGroup;
  q?: string;
  active?: boolean;
}): Promise<ProblemsResult> {
  const { data } = await api.get<ProblemsResult>('/api/dealers/problems', { params });
  return data;
}
