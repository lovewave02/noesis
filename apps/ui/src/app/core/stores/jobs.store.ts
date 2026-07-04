import { inject } from '@angular/core';
import {
  signalStore,
  withState,
  withMethods,
  withComputed,
  patchState,
} from '@ngrx/signals';
import { rxMethod } from '@ngrx/signals/rxjs-interop';
import { pipe, switchMap, tap, catchError, of, interval, Subject, takeUntil } from 'rxjs';
import type { Job } from '../models/job.model';
import type { JobLogEntry } from '../models/job.model';
import { NoesisApiService } from '../services/noesis-api.service';

interface JobsState {
  jobs: Job[];
  loading: boolean;
  tick: number;
  /** True while the SSE connection is in an error state (browser is retrying). */
  sseError: boolean;
}

const initialState: JobsState = {
  jobs: [],
  loading: false,
  tick: Date.now(),
  sseError: false,
};

export const JobsStore = signalStore(
  { providedIn: 'root' },
  withState(initialState),
  withComputed((state) => ({
    runningJobs: () => state.jobs().filter((j) => j.status === 'running'),
    failedJobs: () => state.jobs().filter((j) => j.status === 'failed'),
    pendingJobs: () => state.jobs().filter((j) => j.status === 'pending'),
    hasActiveJobs: () =>
      state.jobs().some((j) => j.status === 'running' || j.status === 'pending'),
  })),
  withMethods((_store, api = inject(NoesisApiService)) => {
    const logReceived = new Subject<JobLogEntry>();
    let eventSource: EventSource | null = null;
    let tickInterval: ReturnType<typeof setInterval> | null = null;
    let pollInterval: ReturnType<typeof setInterval> | null = null;
    // Number of active consumers of the shared SSE connection. The connection
    // (and the polling fallback) stays open as long as any consumer needs it,
    // so one page's ngOnDestroy can't tear it down for the others.
    let sseRefCount = 0;

    const loadJobs = rxMethod<void>(
      pipe(
        tap(() => patchState(_store, { loading: true })),
        switchMap(() =>
          api.listJobs().pipe(
            tap((jobs) => patchState(_store, { jobs, loading: false })),
            catchError(() => {
              patchState(_store, { loading: false });
              return of([]);
            }),
          ),
        ),
      ),
    );

    function startTick(): void {
      if (tickInterval) return;
      tickInterval = setInterval(() => {
        patchState(_store, { tick: Date.now() });
      }, 1000);
    }

    function stopTick(): void {
      if (tickInterval) {
        clearInterval(tickInterval);
        tickInterval = null;
      }
    }

    /**
     * Polls every 20s to refresh the job list when there are active
     * (pending/running) jobs. Provides a fallback in case SSE events
     * are dropped or the worker emits no progress event.
     */
    function startPolling(): void {
      if (pollInterval) return;
      pollInterval = setInterval(() => {
        const store = _store;
        if (store.hasActiveJobs()) {
          api.listJobs().subscribe({
            next: (jobs) => patchState(store, { jobs }),
            // swallow errors — next tick will retry
          });
        }
      }, 20_000);
    }

    function stopPolling(): void {
      if (pollInterval) {
        clearInterval(pollInterval);
        pollInterval = null;
      }
    }

    return {
      loadJobs,
      startTick,
      stopTick,
      retryJob(id: string): void {
        api.retryJob(id).subscribe({ next: () => loadJobs() });
      },
      cancelJob(id: string): void {
        api.cancelJob(id).subscribe({ next: () => loadJobs() });
      },
      deleteJob(id: string): void {
        api.deleteJob(id).subscribe({ next: () => loadJobs() });
      },
      connectSse(): void {
        sseRefCount++;
        if (eventSource) return;
        eventSource = new EventSource(api.getJobStreamUrl());
        eventSource.addEventListener('open', () => {
          patchState(_store, { sseError: false });
          // Reconcile any events missed while disconnected (initial connect
          // is harmless — it just refreshes the list).
          api.listJobs().subscribe({
            next: (jobs) => patchState(_store, { jobs }),
          });
        });
        eventSource.addEventListener('job', (e: MessageEvent) => {
          try {
            const updated: Partial<Job> & { id: string } = JSON.parse(e.data);
            patchState(_store, (state) => ({
              jobs: state.jobs.map((j) => (j.id === updated.id ? { ...j, ...updated } : j)),
            }));
          } catch {
            // ignore malformed frames
          }
        });
        eventSource.addEventListener('log', (e: MessageEvent) => {
          try {
            const entry: JobLogEntry = JSON.parse(e.data);
            logReceived.next(entry);
          } catch {
            // ignore malformed frames
          }
        });
        eventSource.addEventListener('error', () => {
          // EventSource reconnects automatically; flag it so the UI (and the
          // polling fallback) know live updates are currently unreliable.
          console.warn('[jobs-store] SSE connection error — browser is retrying');
          patchState(_store, { sseError: true });
        });
        startPolling();
      },
      disconnectSse: disconnectSseImpl,
      logEvents: () => logReceived.asObservable(),
    };

    function disconnectSseImpl() {
      sseRefCount = Math.max(0, sseRefCount - 1);
      if (sseRefCount > 0) return;
      eventSource?.close();
      eventSource = null;
      stopPolling();
    }
  }),
);
