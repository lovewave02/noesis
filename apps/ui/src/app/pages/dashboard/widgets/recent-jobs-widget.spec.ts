import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { RecentJobsWidget } from './recent-jobs-widget';
import { JobsStore } from '../../../core/stores/jobs.store';
import type { Job } from '../../../core/models/job.model';

function job(id: string, createdAt: string, status: Job['status'] = 'done'): Job {
  return {
    id,
    sourceId: 's1',
    type: 'import',
    status,
    error: null,
    retryCount: 0,
    maxRetries: 3,
    durationMs: 1000,
    startedAt: null,
    finishedAt: null,
    createdAt,
  };
}

describe('RecentJobsWidget', () => {
  let httpTesting: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [RecentJobsWidget],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    }).compileComponents();

    httpTesting = TestBed.inject(HttpTestingController);
  });

  function createWithJobs(jobs: Job[]) {
    const store = TestBed.inject(JobsStore);
    store.loadJobs();
    httpTesting.expectOne('/api/jobs').flush(jobs);
    const fixture = TestBed.createComponent(RecentJobsWidget);
    fixture.detectChanges();
    return fixture;
  }

  it('shows an empty message when there are no jobs', () => {
    const fixture = createWithJobs([]);
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('No recent jobs');
  });

  it('renders at most the 5 most recent jobs, newest first', () => {
    const jobs = Array.from({ length: 7 }, (_, i) =>
      job(`j${i}`, `2026-01-0${i + 1}T00:00:00Z`),
    );
    const fixture = createWithJobs(jobs);

    const links = (fixture.nativeElement as HTMLElement).querySelectorAll('a');
    expect(links).toHaveLength(5);
    // newest job (j6, created 2026-01-07) first
    expect(links[0].getAttribute('href')).toBe('/jobs/j6');
    expect(links[4].getAttribute('href')).toBe('/jobs/j2');
  });

  it('renders a status badge per job', () => {
    const fixture = createWithJobs([job('j1', '2026-01-01T00:00:00Z', 'failed')]);
    const badge = (fixture.nativeElement as HTMLElement).querySelector('app-job-status-badge');
    expect(badge?.textContent).toContain('failed');
  });
});
