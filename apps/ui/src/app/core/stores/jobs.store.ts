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
    const sseReconnected = new Subject<void>();
    let eventSource: EventSource | null = null;
    let tickInterval: ReturnType<typeof setInterval> | null = null;
    let pollInterval: ReturnType<typeof setInterval> | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let reconnectDelayMs = 1000;
    const RECONNECT_DELAY_CAP_MS = 15_000;
    let hasConnectedOnce = false;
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
        openEventSource();
        startPolling();
      },
      disconnectSse: disconnectSseImpl,
      logEvents: () => logReceived.asObservable(),
      sseReconnected$: () => sseReconnected.asObservable(),
    };

    function openEventSource(): void {
      eventSource = new EventSource(api.getJobStreamUrl());
      eventSource.addEventListener('open', () => {
        patchState(_store, { sseError: false });
        reconnectDelayMs = 1000;
        // Reconcile any events missed while disconnected (initial connect
        // is harmless — it just refreshes the list).
        api.listJobs().subscribe({
          next: (jobs) => patchState(_store, { jobs }),
        });
        if (hasConnectedOnce) {
          sseReconnected.next();
        }
        hasConnectedOnce = true;
      });
      eventSource.addEventListener('job', (e: MessageEvent) => {
        try {
          const updated: Partial<Job> & { id: string } = JSON.parse(e.data);
          const state = _store;
          if (!state.jobs().some((j) => j.id === updated.id)) {
            loadJobs();
            return;
          }
          patchState(_store, (s) => ({
            jobs: s.jobs.map((j) => (j.id === updated.id ? { ...j, ...updated } : j)),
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
        patchState(_store, { sseError: true });
        // A CLOSED readyState means the browser hit a fatal error (e.g. an
        // HTTP error response from a dev-server restart) and, per the
        // EventSource spec, will NOT retry on its own. CONNECTING means the
        // browser is already retrying the connection itself.
        if (eventSource?.readyState !== EventSource.CLOSED) {
          console.warn('[jobs-store] SSE connection error — browser is retrying');
          return;
        }
        console.warn('[jobs-store] SSE connection fatally closed — scheduling reconnect');
        eventSource?.close();
        eventSource = null;
        scheduleReconnect();
      });
    }

    function scheduleReconnect(): void {
      if (reconnectTimer || sseRefCount <= 0) return;
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        reconnectDelayMs = Math.min(reconnectDelayMs * 2, RECONNECT_DELAY_CAP_MS);
        if (sseRefCount > 0) {
          openEventSource();
        }
      }, reconnectDelayMs);
    }

    function disconnectSseImpl() {
      sseRefCount = Math.max(0, sseRefCount - 1);
      if (sseRefCount > 0) return;
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      eventSource?.close();
      eventSource = null;
      stopPolling();
    }
  }),
);
