import { TestBed } from '@angular/core/testing';
import { JobStatusBadgeComponent } from './job-status-badge';
import type { JobStatus } from '../../../core/models/job.model';

describe('JobStatusBadgeComponent', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [JobStatusBadgeComponent],
    }).compileComponents();
  });

  function create(status: JobStatus) {
    const fixture = TestBed.createComponent(JobStatusBadgeComponent);
    fixture.componentRef.setInput('status', status);
    fixture.detectChanges();
    return fixture;
  }

  it.each<JobStatus>(['pending', 'running', 'done', 'failed', 'cancelled'])(
    'renders the %s status text and class',
    (status) => {
      const fixture = create(status);
      const badge = (fixture.nativeElement as HTMLElement).querySelector('span.badge');

      expect(badge?.textContent).toContain(status);
      expect(badge?.classList.contains(`badge-${status}`)).toBe(true);
    },
  );

  it('spins the icon only while running', () => {
    const running = create('running');
    expect(
      (running.nativeElement as HTMLElement).querySelector('.icon')?.classList.contains('spin'),
    ).toBe(true);

    const done = create('done');
    expect(
      (done.nativeElement as HTMLElement).querySelector('.icon')?.classList.contains('spin'),
    ).toBe(false);
  });
});
