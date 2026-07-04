import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';

const { MockChart } = vi.hoisted(() => {
  class MockChart {
    static instances: MockChart[] = [];
    static register = vi.fn();
    data: any;
    update = vi.fn();
    destroy = vi.fn();
    constructor(
      public canvas: unknown,
      public config: any,
    ) {
      this.data = config.data;
      MockChart.instances.push(this);
    }
  }
  return { MockChart };
});

vi.mock('chart.js', () => ({
  Chart: MockChart,
  registerables: [],
}));

import { SourcesChartWidget } from './sources-chart-widget';

const SOURCE = (id: string, name: string) => ({
  id,
  name,
  url: `https://example.com/${id}`,
  importerType: 'llmstxt',
  enabled: true,
  config: null,
  schedule: null,
  lastImportedAt: null,
});

describe('SourcesChartWidget', () => {
  let httpTesting: HttpTestingController;

  beforeEach(async () => {
    MockChart.instances = [];

    await TestBed.configureTestingModule({
      imports: [SourcesChartWidget],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();

    httpTesting = TestBed.inject(HttpTestingController);
  });

  it('shows the empty state when no sources exist', () => {
    const fixture = TestBed.createComponent(SourcesChartWidget);
    fixture.detectChanges();

    httpTesting.expectOne('/api/sources').flush([]);
    fixture.detectChanges();

    expect((fixture.nativeElement as HTMLElement).textContent).toContain(
      'No sources configured',
    );
    expect(MockChart.instances).toHaveLength(0);
  });

  it('fetches per-source stats and builds the chart from them', async () => {
    const fixture = TestBed.createComponent(SourcesChartWidget);
    fixture.detectChanges();

    httpTesting.expectOne('/api/sources').flush([SOURCE('s1', 'Angular'), SOURCE('s2', 'React')]);
    httpTesting.expectOne('/api/sources/s1/stats').flush({
      docCount: 1, chunkCount: 42, avgTokenCount: null, latestJobStatus: null, latestJobDurationMs: null,
    });
    httpTesting.expectOne('/api/sources/s2/stats').flush({
      docCount: 1, chunkCount: 7, avgTokenCount: null, latestJobStatus: null, latestJobDurationMs: null,
    });
    fixture.detectChanges();
    // afterNextRender defers chart creation to the next macrotask
    await fixture.whenStable();
    fixture.detectChanges();

    expect(MockChart.instances).toHaveLength(1);
    const chart = MockChart.instances[0];
    expect(chart.data.labels).toEqual(['Angular', 'React']);
    expect(chart.data.datasets[0].data).toEqual([42, 7]);
  });

  it('destroys the chart on component destroy', async () => {
    const fixture = TestBed.createComponent(SourcesChartWidget);
    fixture.detectChanges();

    httpTesting.expectOne('/api/sources').flush([SOURCE('s1', 'Angular')]);
    httpTesting.expectOne('/api/sources/s1/stats').flush({
      docCount: 1, chunkCount: 1, avgTokenCount: null, latestJobStatus: null, latestJobDurationMs: null,
    });
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(MockChart.instances).toHaveLength(1);
    fixture.destroy();
    expect(MockChart.instances[0].destroy).toHaveBeenCalled();
  });
});
