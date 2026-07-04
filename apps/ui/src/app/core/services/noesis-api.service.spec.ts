import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import type { Observable } from 'rxjs';
import { NoesisApiService } from './noesis-api.service';
import { SettingsService } from './settings.service';

describe('NoesisApiService', () => {
  let api: NoesisApiService;
  let httpTesting: HttpTestingController;
  let settings: SettingsService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });

    api = TestBed.inject(NoesisApiService);
    httpTesting = TestBed.inject(HttpTestingController);
    settings = TestBed.inject(SettingsService);
    settings.baseUrl.set('');
  });

  afterEach(() => {
    httpTesting.verify();
  });

  describe('base URL handling', () => {
    it('uses relative paths when no base URL is configured', () => {
      api.listSources().subscribe();
      httpTesting.expectOne('/api/sources').flush([]);
    });

    it('prefixes the configured base URL and strips trailing slashes', () => {
      settings.baseUrl.set('https://noesis.example.com///');
      api.listSources().subscribe();
      httpTesting.expectOne('https://noesis.example.com/api/sources').flush([]);
    });

    it('getJobStreamUrl respects the base URL', () => {
      settings.baseUrl.set('https://noesis.example.com');
      expect(api.getJobStreamUrl()).toBe('https://noesis.example.com/api/jobs/stream');
    });
  });

  describe('sources endpoints', () => {
    it.each([
      ['listSources', () => api.listSources(), 'GET', '/api/sources'],
      ['getSource', () => api.getSource('s1'), 'GET', '/api/sources/s1'],
      ['deleteSource', () => api.deleteSource('s1'), 'DELETE', '/api/sources/s1'],
      ['getSourceStats', () => api.getSourceStats('s1'), 'GET', '/api/sources/s1/stats'],
      ['getSourceDocs', () => api.getSourceDocs('s1'), 'GET', '/api/sources/s1/docs'],
    ] as ReadonlyArray<[string, () => Observable<unknown>, string, string]>)(
      '%s issues %s %s',
      (_name, call, method, url) => {
        call().subscribe();
        const req = httpTesting.expectOne(url);
        expect(req.request.method).toBe(method);
        req.flush(null);
      },
    );

    it('createSource POSTs the dto', () => {
      const dto = { name: 'N', url: 'https://x', importerType: 'llmstxt' };
      api.createSource(dto).subscribe();

      const req = httpTesting.expectOne('/api/sources');
      expect(req.request.method).toBe('POST');
      expect(req.request.body).toEqual(dto);
      req.flush(null);
    });

    it('updateSource PATCHes the dto', () => {
      api.updateSource('s1', { enabled: false }).subscribe();

      const req = httpTesting.expectOne('/api/sources/s1');
      expect(req.request.method).toBe('PATCH');
      expect(req.request.body).toEqual({ enabled: false });
      req.flush(null);
    });

    it('triggerImport POSTs an empty body', () => {
      api.triggerImport('s1').subscribe();

      const req = httpTesting.expectOne('/api/sources/s1/import');
      expect(req.request.method).toBe('POST');
      expect(req.request.body).toEqual({});
      req.flush(null);
    });
  });

  describe('jobs endpoints', () => {
    it.each([
      ['listJobs', () => api.listJobs(), 'GET', '/api/jobs'],
      ['getJob', () => api.getJob('j1'), 'GET', '/api/jobs/j1'],
      ['retryJob', () => api.retryJob('j1'), 'POST', '/api/jobs/j1/retry'],
      ['cancelJob', () => api.cancelJob('j1'), 'POST', '/api/jobs/j1/cancel'],
      ['deleteJob', () => api.deleteJob('j1'), 'DELETE', '/api/jobs/j1'],
      ['getJobLogs', () => api.getJobLogs('j1'), 'GET', '/api/jobs/j1/logs'],
    ] as ReadonlyArray<[string, () => Observable<unknown>, string, string]>)(
      '%s issues %s %s',
      (_name, call, method, url) => {
        call().subscribe();
        const req = httpTesting.expectOne(url);
        expect(req.request.method).toBe(method);
        req.flush(null);
      },
    );
  });

  describe('search', () => {
    it('builds the query string from required and optional params', () => {
      api.search({ q: 'how do I?', source: 'Angular', limit: 5 }).subscribe();

      const req = httpTesting.expectOne(
        (r) => r.url.startsWith('/api/search?'),
      );
      const params = new URLSearchParams(req.request.url.split('?')[1]);
      expect(params.get('q')).toBe('how do I?');
      expect(params.get('source')).toBe('Angular');
      expect(params.get('limit')).toBe('5');
      req.flush([]);
    });

    it('omits optional params when not provided', () => {
      api.search({ q: 'test' }).subscribe();

      const req = httpTesting.expectOne((r) => r.url.startsWith('/api/search?'));
      const params = new URLSearchParams(req.request.url.split('?')[1]);
      expect(params.get('q')).toBe('test');
      expect(params.has('source')).toBe(false);
      expect(params.has('limit')).toBe(false);
      req.flush([]);
    });
  });

  describe('stats, health, browse', () => {
    it.each([
      ['getStats', () => api.getStats(), '/api/stats'],
      ['getHealth', () => api.getHealth(), '/healthz/ready'],
      ['getChunk', () => api.getChunk('c1'), '/api/chunks/c1'],
    ] as ReadonlyArray<[string, () => Observable<unknown>, string]>)(
      '%s issues GET %s',
      (_name, call, url) => {
        call().subscribe();
        const req = httpTesting.expectOne(url);
        expect(req.request.method).toBe('GET');
        req.flush(null);
      },
    );

    it('getDocChunks passes offset/limit as query params', () => {
      api.getDocChunks('d1', 100, 25).subscribe();

      const req = httpTesting.expectOne(
        (r) => r.url === '/api/docs/d1/chunks',
      );
      expect(req.request.params.get('offset')).toBe('100');
      expect(req.request.params.get('limit')).toBe('25');
      req.flush(null);
    });

    it('getDocChunks defaults to offset 0, limit 50', () => {
      api.getDocChunks('d1').subscribe();

      const req = httpTesting.expectOne((r) => r.url === '/api/docs/d1/chunks');
      expect(req.request.params.get('offset')).toBe('0');
      expect(req.request.params.get('limit')).toBe('50');
      req.flush(null);
    });
  });
});
