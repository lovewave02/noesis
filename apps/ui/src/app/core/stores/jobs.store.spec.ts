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
  private listeners: Record<string, ((e: MessageEvent) => void)[]> = {};
  close = vi.fn();

  constructor(public url: string) {
    FakeEventSource.instances.push(this);
  }

  addEventListener(type: string, cb: (e: MessageEvent) => void) {
    (this.listeners[type] ??= []).push(cb);
  }

  fire(type: string, data?: unknown) {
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
});
