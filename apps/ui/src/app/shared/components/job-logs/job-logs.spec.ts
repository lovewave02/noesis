import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { Subject } from 'rxjs';
import { JobLogsComponent } from './job-logs';
import { JobsStore } from '../../../core/stores/jobs.store';
import type { JobLogEntry } from '../../../core/models/job.model';

function entry(id: string, jobId: string, message: string, level = 'info'): JobLogEntry {
  return { id, jobId, message, level, createdAt: '2026-07-04T10:00:00Z' };
}

describe('JobLogsComponent', () => {
  let httpTesting: HttpTestingController;
  let logEvents: Subject<JobLogEntry>;
  let sseReconnected: Subject<void>;

  beforeEach(async () => {
    logEvents = new Subject<JobLogEntry>();
    sseReconnected = new Subject<void>();

    await TestBed.configureTestingModule({
      imports: [JobLogsComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        {
          provide: JobsStore,
          useValue: {
            logEvents: () => logEvents.asObservable(),
            sseReconnected$: () => sseReconnected.asObservable(),
          },
        },
      ],
    }).compileComponents();

    httpTesting = TestBed.inject(HttpTestingController);
  });

  function create(jobId = 'j1') {
    const fixture = TestBed.createComponent(JobLogsComponent);
    fixture.componentRef.setInput('jobId', jobId);
    fixture.detectChanges();
    return fixture;
  }

  it('loads historical logs (reversed to chronological order)', () => {
    const fixture = create();

    // API returns newest-first; the component reverses to chronological.
    httpTesting.expectOne('/api/jobs/j1/logs').flush([
      entry('l2', 'j1', 'second'),
      entry('l1', 'j1', 'first'),
    ]);
    fixture.detectChanges();

    const rows = (fixture.nativeElement as HTMLElement).querySelectorAll('.log-entry');
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain('first');
    expect(rows[1].textContent).toContain('second');
  });

  it('shows an empty state before any log arrives', () => {
    const fixture = create();
    httpTesting.expectOne('/api/jobs/j1/logs').flush([]);
    fixture.detectChanges();

    expect((fixture.nativeElement as HTMLElement).textContent).toContain('No log entries yet');
  });

  it('appends live SSE log events for its own job', () => {
    const fixture = create('j1');
    httpTesting.expectOne('/api/jobs/j1/logs').flush([entry('l1', 'j1', 'historical')]);
    fixture.detectChanges();

    logEvents.next(entry('l2', 'j1', 'live event'));
    fixture.detectChanges();

    const rows = (fixture.nativeElement as HTMLElement).querySelectorAll('.log-entry');
    expect(rows).toHaveLength(2);
    expect(rows[1].textContent).toContain('live event');
  });

  it('ignores SSE log events for other jobs', () => {
    const fixture = create('j1');
    httpTesting.expectOne('/api/jobs/j1/logs').flush([]);
    fixture.detectChanges();

    logEvents.next(entry('l9', 'other-job', 'not for us'));
    fixture.detectChanges();

    expect((fixture.nativeElement as HTMLElement).textContent).not.toContain('not for us');
  });

  it('deduplicates a live event that matches the last entry', () => {
    const fixture = create('j1');
    httpTesting.expectOne('/api/jobs/j1/logs').flush([]);
    fixture.detectChanges();

    logEvents.next(entry('l1', 'j1', 'once'));
    logEvents.next(entry('l1', 'j1', 'once'));
    fixture.detectChanges();

    const rows = (fixture.nativeElement as HTMLElement).querySelectorAll('.log-entry');
    expect(rows).toHaveLength(1);
  });

  it('applies the level class to log messages', () => {
    const fixture = create('j1');
    httpTesting.expectOne('/api/jobs/j1/logs').flush([entry('l1', 'j1', 'boom', 'error')]);
    fixture.detectChanges();

    expect((fixture.nativeElement as HTMLElement).querySelector('.level-error')?.textContent).toContain('boom');
  });

  it('re-fetches and replaces logs when the SSE connection reconnects', () => {
    const fixture = create('j1');
    httpTesting.expectOne('/api/jobs/j1/logs').flush([entry('l1', 'j1', 'stale')]);
    fixture.detectChanges();

    sseReconnected.next();

    httpTesting
      .expectOne('/api/jobs/j1/logs')
      .flush([entry('l2', 'j1', 'fresh-second'), entry('l1', 'j1', 'fresh-first')]);
    fixture.detectChanges();

    const rows = (fixture.nativeElement as HTMLElement).querySelectorAll('.log-entry');
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain('fresh-first');
    expect(rows[1].textContent).toContain('fresh-second');
  });
});
