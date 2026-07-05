import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { JobsStore } from './jobs.store';
import type { Job } from '../models/job.model';

const RUNNING_JOB: Job = {
  id: 'j1',
  sourceId: 's1',
  type: 'import',
  status: 'running',
  error: null,
  retryCount: 0,
  maxRetries: 3,
  durationMs: null,
  startedAt: null,
  finishedAt: null,
  createdAt: '2026-01-01T00:00:00Z',
};

/** Minimal EventSource fake that records listeners and exposes a fire() helper. */
class FakeEventSource {
  static instances: FakeEventSource[] = [];
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 2;

  private listeners: Record<string, ((e: MessageEvent) => void)[]> = {};
  close = vi.fn(() => {
    this.readyState = FakeEventSource.CLOSED;
  });
  readyState: number = FakeEventSource.CONNECTING;

  constructor(public url: string) {
    FakeEventSource.instances.push(this);
  }

  addEventListener(type: string, cb: (e: MessageEvent) => void) {
    (this.listeners[type] ??= []).push(cb);
  }

  fire(type: string, data?: unknown) {
    if (type === 'open') this.readyState = FakeEventSource.OPEN;
    this.listeners[type]?.forEach((cb) =>
      cb(new MessageEvent(type, { data: data === undefined ? undefined : JSON.stringify(data) })),
    );
  }
}

describe('JobsStore SSE lifecycle', () => {
  let httpTesting: HttpTestingController;
  let store: InstanceType<typeof JobsStore>;

  beforeEach(() => {
    FakeEventSource.instances = [];
    vi.stubGlobal('EventSource', FakeEventSource);

    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });

    httpTesting = TestBed.inject(HttpTestingController);
    store = TestBed.inject(JobsStore);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('opens a single shared EventSource across multiple consumers', () => {
    store.connectSse();
    store.connectSse();

    expect(FakeEventSource.instances).toHaveLength(1);
  });

  it('keeps the connection open when one of several consumers disconnects', () => {
    store.connectSse();
    store.connectSse();

    store.disconnectSse();

    expect(FakeEventSource.instances[0].close).not.toHaveBeenCalled();
  });

  it('closes the connection when the last consumer disconnects', () => {
    store.connectSse();
    store.connectSse();

    store.disconnectSse();
    store.disconnectSse();

    expect(FakeEventSource.instances[0].close).toHaveBeenCalledTimes(1);
  });

  it('refreshes the job list on SSE open to reconcile missed events', () => {
    store.connectSse();

    FakeEventSource.instances[0].fire('open');

    const req = httpTesting.expectOne('/api/jobs');
    req.flush([RUNNING_JOB]);
    expect(store.jobs()).toEqual([RUNNING_JOB]);
  });

  it('sets the sseError flag on EventSource errors and clears it on open', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    store.connectSse();

    FakeEventSource.instances[0].fire('error');
    expect(store.sseError()).toBe(true);
    expect(warnSpy).toHaveBeenCalled();

    FakeEventSource.instances[0].fire('open');
    expect(store.sseError()).toBe(false);
    httpTesting.expectOne('/api/jobs').flush([]);
    warnSpy.mockRestore();
  });

  it('merges job events into existing state by id', () => {
    store.connectSse();
    FakeEventSource.instances[0].fire('open');
    httpTesting.expectOne('/api/jobs').flush([RUNNING_JOB]);

    FakeEventSource.instances[0].fire('job', { id: 'j1', status: 'done', durationMs: 900 });

    expect(store.jobs()[0].status).toBe('done');
    expect(store.jobs()[0].durationMs).toBe(900);
  });

  it('reconnecting after a full disconnect opens a fresh EventSource', () => {
    store.connectSse();
    store.disconnectSse();
    store.connectSse();

    expect(FakeEventSource.instances).toHaveLength(2);
    store.disconnectSse();
  });

  describe('fatal close reconnection', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('reconnects after a fatal close (readyState = CLOSED)', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      store.connectSse();
      const first = FakeEventSource.instances[0];
      first.readyState = FakeEventSource.CLOSED;

      first.fire('error');
      expect(FakeEventSource.instances).toHaveLength(1);

      vi.advanceTimersByTime(1000);

      expect(FakeEventSource.instances).toHaveLength(2);
      warnSpy.mockRestore();
    });

    it('does not reconnect on a transient error (readyState = CONNECTING)', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      store.connectSse();
      const first = FakeEventSource.instances[0];
      first.readyState = FakeEventSource.CONNECTING;

      first.fire('error');
      vi.advanceTimersByTime(20_000);

      expect(FakeEventSource.instances).toHaveLength(1);
      warnSpy.mockRestore();
    });

    it('cancels a pending reconnect when disconnectSse is called', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      store.connectSse();
      const first = FakeEventSource.instances[0];
      first.readyState = FakeEventSource.CLOSED;
      first.fire('error');

      store.disconnectSse();
      vi.advanceTimersByTime(20_000);

      expect(FakeEventSource.instances).toHaveLength(1);
      warnSpy.mockRestore();
    });
  });

  it('reloads the job list when a job event references an unknown job id', () => {
    store.connectSse();
    FakeEventSource.instances[0].fire('open');
    httpTesting.expectOne('/api/jobs').flush([]);

    FakeEventSource.instances[0].fire('job', { id: 'unknown', status: 'done' });

    httpTesting.expectOne('/api/jobs').flush([RUNNING_JOB]);
    expect(store.jobs()).toEqual([RUNNING_JOB]);
  });
});

describe('JobsStore state and actions', () => {
  let httpTesting: HttpTestingController;
  let store: InstanceType<typeof JobsStore>;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });

    httpTesting = TestBed.inject(HttpTestingController);
    store = TestBed.inject(JobsStore);
  });

  function loadWith(jobs: Job[]) {
    store.loadJobs();
    httpTesting.expectOne('/api/jobs').flush(jobs);
  }

  it('loadJobs populates state and clears the loading flag', () => {
    store.loadJobs();
    expect(store.loading()).toBe(true);

    httpTesting.expectOne('/api/jobs').flush([RUNNING_JOB]);

    expect(store.loading()).toBe(false);
    expect(store.jobs()).toEqual([RUNNING_JOB]);
  });

  it('loadJobs swallows errors and stops loading', () => {
    store.loadJobs();
    httpTesting
      .expectOne('/api/jobs')
      .flush({ message: 'boom' }, { status: 500, statusText: 'Server Error' });

    expect(store.loading()).toBe(false);
  });

  it('computes running/pending/failed views and hasActiveJobs', () => {
    loadWith([
      RUNNING_JOB,
      { ...RUNNING_JOB, id: 'j2', status: 'pending' },
      { ...RUNNING_JOB, id: 'j3', status: 'failed' },
      { ...RUNNING_JOB, id: 'j4', status: 'done' },
    ]);

    expect(store.runningJobs().map((j) => j.id)).toEqual(['j1']);
    expect(store.pendingJobs().map((j) => j.id)).toEqual(['j2']);
    expect(store.failedJobs().map((j) => j.id)).toEqual(['j3']);
    expect(store.hasActiveJobs()).toBe(true);
  });

  it('hasActiveJobs is false when all jobs are terminal', () => {
    loadWith([{ ...RUNNING_JOB, status: 'done' }]);
    expect(store.hasActiveJobs()).toBe(false);
  });

  it('retryJob posts the retry then reloads the list', () => {
    store.retryJob('j1');

    const retry = httpTesting.expectOne('/api/jobs/j1/retry');
    expect(retry.request.method).toBe('POST');
    retry.flush({});

    httpTesting.expectOne('/api/jobs').flush([]);
  });

  it('cancelJob posts the cancel then reloads the list', () => {
    store.cancelJob('j1');

    const cancel = httpTesting.expectOne('/api/jobs/j1/cancel');
    expect(cancel.request.method).toBe('POST');
    cancel.flush({});

    httpTesting.expectOne('/api/jobs').flush([]);
  });

  it('deleteJob deletes then reloads the list', () => {
    store.deleteJob('j1');

    const del = httpTesting.expectOne('/api/jobs/j1');
    expect(del.request.method).toBe('DELETE');
    del.flush({});

    httpTesting.expectOne('/api/jobs').flush([]);
  });
});
