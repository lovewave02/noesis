import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { AppShell } from './app-shell';
import { SettingsService } from '../core/services/settings.service';

/** Minimal EventSource stub — jsdom does not provide EventSource. */
class FakeEventSource {
  static instances: FakeEventSource[] = [];
  close = vi.fn();
  addEventListener = vi.fn();
  constructor(public url: string) {
    FakeEventSource.instances.push(this);
  }
}

describe('AppShell', () => {
  let httpTesting: HttpTestingController;

  beforeEach(async () => {
    FakeEventSource.instances = [];
    vi.stubGlobal('EventSource', FakeEventSource);

    await TestBed.configureTestingModule({
      imports: [AppShell],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    }).compileComponents();

    httpTesting = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('creates the shell and loads jobs + opens the app-wide SSE stream', () => {
    const fixture = TestBed.createComponent(AppShell);
    fixture.detectChanges();

    expect(fixture.componentInstance).toBeTruthy();
    // App-lifetime jobs bootstrap (see #347): one initial load + one SSE connection.
    httpTesting.expectOne('/api/jobs').flush([]);
    expect(FakeEventSource.instances).toHaveLength(1);
    expect(FakeEventSource.instances[0].url).toContain('/api/jobs/stream');
  });

  it('shows the missing-API-key alert only when no key is configured', () => {
    const settings = TestBed.inject(SettingsService);

    settings.apiKey.set('');
    let fixture = TestBed.createComponent(AppShell);
    fixture.detectChanges();
    expect((fixture.componentInstance as any).missingApiKeyAlert()).toMatchObject({
      id: 'missing-api-key',
      severity: 'warn',
    });

    settings.apiKey.set('secret');
    fixture = TestBed.createComponent(AppShell);
    fixture.detectChanges();
    expect((fixture.componentInstance as any).missingApiKeyAlert()).toBeUndefined();

    httpTesting.match('/api/jobs').forEach((req) => {
      if (!req.cancelled) req.flush([]);
    });
  });
});
