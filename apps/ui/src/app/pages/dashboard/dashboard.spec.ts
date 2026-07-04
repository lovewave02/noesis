import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';

const { MockChart } = vi.hoisted(() => {
  class MockChart {
    static register = vi.fn();
    update = vi.fn();
    destroy = vi.fn();
    data: any;
    constructor(_canvas: unknown, config: any) {
      this.data = config.data;
    }
  }
  return { MockChart };
});

vi.mock('chart.js', () => ({
  Chart: MockChart,
  registerables: [],
}));

import { Dashboard } from './dashboard';

describe('Dashboard', () => {
  let httpTesting: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [Dashboard],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    }).compileComponents();

    httpTesting = TestBed.inject(HttpTestingController);
  });

  it('renders the toolbar and all dashboard widgets', () => {
    const fixture = TestBed.createComponent(Dashboard);
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('Dashboard');
    expect(el.querySelector('app-queue-health-widget')).toBeTruthy();
    expect(el.querySelector('app-stats-widget')).toBeTruthy();
    expect(el.querySelector('app-recent-jobs-widget')).toBeTruthy();
    expect(el.querySelector('app-sources-chart-widget')).toBeTruthy();

    // Flush the requests the widgets fire so nothing leaks between tests.
    httpTesting.match(() => true).forEach((req) => req.flush([]));
  });
});
