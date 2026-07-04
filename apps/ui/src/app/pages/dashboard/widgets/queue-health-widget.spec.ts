import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { QueueHealthWidget } from './queue-health-widget';
import type { HealthInfo } from '../../../core/models/stats.model';

function healthWith(queue: HealthInfo['queue'], pendingJobs = 0): HealthInfo {
  return {
    status: 'ok',
    provider: 'local',
    model: 'test-model',
    dimensions: 768,
    schedulerRunning: true,
    pendingJobs,
    totalSources: 1,
    queue,
  };
}

describe('QueueHealthWidget', () => {
  let httpTesting: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [QueueHealthWidget],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();

    httpTesting = TestBed.inject(HttpTestingController);
  });

  function create() {
    const fixture = TestBed.createComponent(QueueHealthWidget);
    fixture.detectChanges();
    return fixture;
  }

  it('renders queue depth and worker count', () => {
    const fixture = create();
    httpTesting
      .expectOne('/healthz/ready')
      .flush(healthWith({ waiting: 3, active: 1, delayed: 0, failed: 2, workers: 2 }));
    fixture.detectChanges();

    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('Workers');
    expect(text).toContain('2');
    expect(text).toContain('Queued');
    expect(text).toContain('3');
  });

  it('shows a warning when imports are queued but no worker is connected', () => {
    const fixture = create();
    httpTesting
      .expectOne('/healthz/ready')
      .flush(healthWith({ waiting: 1, active: 0, delayed: 0, failed: 0, workers: 0 }));
    fixture.detectChanges();

    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('no worker is connected');
  });

  it('shows no warning when a worker is connected', () => {
    const fixture = create();
    httpTesting
      .expectOne('/healthz/ready')
      .flush(healthWith({ waiting: 5, active: 1, delayed: 0, failed: 0, workers: 1 }));
    fixture.detectChanges();

    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).not.toContain('no worker is connected');
  });

  it('shows no warning when the queue is idle with zero workers', () => {
    const fixture = create();
    httpTesting
      .expectOne('/healthz/ready')
      .flush(healthWith({ waiting: 0, active: 0, delayed: 0, failed: 0, workers: 0 }));
    fixture.detectChanges();

    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).not.toContain('no worker is connected');
  });

  it('uses the degraded 503 body and flags Redis as unreachable when queue is null', () => {
    const fixture = create();
    httpTesting.expectOne('/healthz/ready').flush(
      { ...healthWith(null), status: 'degraded', redis: 'unreachable' },
      { status: 503, statusText: 'Service Unavailable' },
    );
    fixture.detectChanges();

    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('Redis is unreachable');
  });
});
