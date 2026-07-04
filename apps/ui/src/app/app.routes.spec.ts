import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { RouterTestingHarness } from '@angular/router/testing';
import { ActivatedRoute } from '@angular/router';
import { provideRouter } from '@angular/router';
import { By } from '@angular/platform-browser';
import type { Type } from '@angular/core';
import { HelixEmpty, helixBreadcrumbsFromRoutes } from '@gravionlabs/helix';
import { MessageService, ConfirmationService } from 'primeng/api';
import { routes } from './app.routes';
import { Dashboard } from './pages/dashboard/dashboard';
import { Settings } from './pages/settings/settings';
import { SourcesList } from './pages/sources/sources-list';
import { SourceDetail } from './pages/sources/source-detail';
import { JobsList } from './pages/jobs/jobs-list';
import { JobDetail } from './pages/jobs/job-detail';
import { Query } from './pages/query/query';

/** Minimal EventSource stub — jsdom does not provide EventSource. */
class FakeEventSource {
  close = vi.fn();
  addEventListener = vi.fn();
}

describe('routes / breadcrumbs', () => {
  let httpTesting: HttpTestingController;

  beforeEach(async () => {
    vi.stubGlobal('EventSource', FakeEventSource);

    await TestBed.configureTestingModule({
      providers: [
        provideRouter(routes),
        provideHttpClient(),
        provideHttpClientTesting(),
        MessageService,
        ConfirmationService,
      ],
    }).compileComponents();

    httpTesting = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function breadcrumbLabelsFor(route: ActivatedRoute): unknown[] {
    return helixBreadcrumbsFromRoutes(route).map((item) => item.label);
  }

  function activatedComponent<T>(harness: RouterTestingHarness, type: Type<T>): T {
    return harness.fixture.debugElement.query(By.directive(type)).componentInstance as T;
  }

  /**
   * Flushes every open /api/jobs request. The AppShell layout route loads the
   * job list app-wide (in addition to any page-level load), so these tests can
   * see more than one request for it.
   */
  function flushJobs(jobs: unknown[]): void {
    httpTesting.match('/api/jobs').forEach((req) => {
      if (!req.cancelled) req.flush(jobs);
    });
  }

  it('/ activates the Dashboard with the "Dashboard" breadcrumb', async () => {
    const harness = await RouterTestingHarness.create('/');
    expect(activatedComponent(harness, Dashboard)).toBeTruthy();
    expect(breadcrumbLabelsFor(TestBed.inject(ActivatedRoute))).toEqual(['Dashboard']);
  });

  it('/query activates Query with "Knowledge Base > Query"', async () => {
    const harness = await RouterTestingHarness.create('/query');
    httpTesting.expectOne('/api/sources').flush([]);
    expect(activatedComponent(harness, Query)).toBeTruthy();
    expect(breadcrumbLabelsFor(TestBed.inject(ActivatedRoute))).toEqual([
      'Knowledge Base',
      'Query',
    ]);
  });

  it('/jobs activates JobsList with "Knowledge Base > Jobs"', async () => {
    const harness = await RouterTestingHarness.create('/jobs');
    flushJobs([]);
    httpTesting.expectOne('/api/sources').flush([]);
    expect(activatedComponent(harness, JobsList)).toBeTruthy();
    expect(breadcrumbLabelsFor(TestBed.inject(ActivatedRoute))).toEqual([
      'Knowledge Base',
      'Jobs',
    ]);
  });

  it('/jobs/:id activates JobDetail with "Knowledge Base > Jobs > Details"', async () => {
    const harness = await RouterTestingHarness.create('/jobs/j1');
    flushJobs([{
      id: 'j1',
      sourceId: null,
      type: 'import',
      status: 'done',
      error: null,
      retryCount: 0,
      maxRetries: 3,
      durationMs: 1000,
      startedAt: null,
      finishedAt: null,
      createdAt: '2026-01-01T00:00:00Z',
    }]);

    expect(activatedComponent(harness, JobDetail)).toBeTruthy();
    expect(breadcrumbLabelsFor(TestBed.inject(ActivatedRoute))).toEqual([
      'Knowledge Base',
      'Jobs',
      'Details',
    ]);
  });

  it('/settings activates Settings component', async () => {
    const harness = await RouterTestingHarness.create('/settings');
    httpTesting.expectOne('/healthz/ready').flush({
      status: 'ok',
      provider: 'local',
      model: 'Xenova/bge-base-en-v1.5',
      dimensions: 768,
      schedulerRunning: true,
      pendingJobs: 0,
      totalSources: 0,
    });
    expect(activatedComponent(harness, Settings)).toBeTruthy();
    expect(breadcrumbLabelsFor(TestBed.inject(ActivatedRoute))).toEqual([]);
  });

  it('/sources activates SourcesList with "Knowledge Base > Sources"', async () => {
    const harness = await RouterTestingHarness.create('/sources');
    httpTesting.expectOne('/api/sources').flush([]);
    expect(activatedComponent(harness, SourcesList)).toBeTruthy();
    expect(breadcrumbLabelsFor(TestBed.inject(ActivatedRoute))).toEqual([
      'Knowledge Base',
      'Sources',
    ]);
  });

  it('/sources/:id activates SourceDetail with "Knowledge Base > Sources > Details"', async () => {
    const harness = await RouterTestingHarness.create('/sources/s1');
    httpTesting.expectOne('/api/sources/s1').flush({
      id: 's1',
      name: 'Test',
      url: 'https://example.com',
      importerType: 'llmstxt',
      enabled: true,
      config: null,
      schedule: null,
      lastImportedAt: null,
    });
    httpTesting.expectOne('/api/sources/s1/stats').flush({
      docCount: 0,
      chunkCount: 0,
      avgTokenCount: null,
      latestJobStatus: null,
      latestJobDurationMs: null,
    });
    flushJobs([]);

    expect(activatedComponent(harness, SourceDetail)).toBeTruthy();
    expect(breadcrumbLabelsFor(TestBed.inject(ActivatedRoute))).toEqual([
      'Knowledge Base',
      'Sources',
      'Details',
    ]);
  });
});
