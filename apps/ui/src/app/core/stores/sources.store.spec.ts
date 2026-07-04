import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { SourcesStore } from './sources.store';
import type { Source } from '../models/source.model';

function source(id: string, overrides: Partial<Source> = {}): Source {
  return {
    id,
    name: `Source ${id}`,
    url: `https://example.com/${id}`,
    importerType: 'llmstxt',
    enabled: true,
    config: null,
    schedule: null,
    lastImportedAt: null,
    ...overrides,
  };
}

describe('SourcesStore', () => {
  let httpTesting: HttpTestingController;
  let store: InstanceType<typeof SourcesStore>;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });

    httpTesting = TestBed.inject(HttpTestingController);
    store = TestBed.inject(SourcesStore);
  });

  afterEach(() => {
    httpTesting.verify();
  });

  describe('loadSources', () => {
    it('loads sources and clears the loading flag', () => {
      store.loadSources();
      expect(store.loading()).toBe(true);

      httpTesting.expectOne('/api/sources').flush([source('s1'), source('s2')]);

      expect(store.loading()).toBe(false);
      expect(store.sources()).toHaveLength(2);
      expect(store.sourceCount()).toBe(2);
    });

    it('records the error and stops loading on failure', () => {
      store.loadSources();
      httpTesting
        .expectOne('/api/sources')
        .flush({ message: 'nope' }, { status: 500, statusText: 'Server Error' });

      expect(store.loading()).toBe(false);
      expect(store.error()).toBeTruthy();
    });
  });

  describe('computed views', () => {
    beforeEach(() => {
      store.loadSources();
      httpTesting
        .expectOne('/api/sources')
        .flush([source('s1'), source('s2', { enabled: false })]);
    });

    it('enabledSources filters disabled sources', () => {
      expect(store.enabledSources().map((s) => s.id)).toEqual(['s1']);
    });

    it('sourceById finds a source or returns undefined', () => {
      expect(store.sourceById()('s2')?.name).toBe('Source s2');
      expect(store.sourceById()('missing')).toBeUndefined();
    });
  });

  describe('createSource', () => {
    it('appends the created source on success', () => {
      store.createSource({ name: 'New', url: 'https://example.com/new', importerType: 'llmstxt' });

      const req = httpTesting.expectOne('/api/sources');
      expect(req.request.method).toBe('POST');
      req.flush(source('s9', { name: 'New' }));

      expect(store.sources().map((s) => s.id)).toEqual(['s9']);
      expect(store.loading()).toBe(false);
    });

    it('records the error on failure', () => {
      store.createSource({ name: 'New', url: 'https://example.com/new', importerType: 'llmstxt' });
      httpTesting
        .expectOne('/api/sources')
        .flush({ message: 'dup' }, { status: 409, statusText: 'Conflict' });

      expect(store.sources()).toEqual([]);
      expect(store.error()).toBeTruthy();
    });
  });

  describe('updateSource', () => {
    beforeEach(() => {
      store.loadSources();
      httpTesting.expectOne('/api/sources').flush([source('s1')]);
    });

    it('applies an optimistic update, then the server response', () => {
      store.updateSource('s1', { name: 'Renamed' });

      // optimistic state before the response lands
      expect(store.sources()[0].name).toBe('Renamed');

      const req = httpTesting.expectOne('/api/sources/s1');
      expect(req.request.method).toBe('PATCH');
      req.flush(source('s1', { name: 'Renamed (server)' }));

      expect(store.sources()[0].name).toBe('Renamed (server)');
    });

    it('rolls back the optimistic update on failure', () => {
      store.updateSource('s1', { name: 'Renamed' });
      httpTesting
        .expectOne('/api/sources/s1')
        .flush({ message: 'boom' }, { status: 500, statusText: 'Server Error' });

      expect(store.sources()[0].name).toBe('Source s1');
      expect(store.error()).toBeTruthy();
    });
  });

  describe('deleteSource', () => {
    beforeEach(() => {
      store.loadSources();
      httpTesting.expectOne('/api/sources').flush([source('s1'), source('s2')]);
    });

    it('removes the source optimistically and keeps it removed on success', () => {
      store.deleteSource('s1');
      expect(store.sources().map((s) => s.id)).toEqual(['s2']);

      httpTesting.expectOne('/api/sources/s1').flush(null);
      expect(store.sources().map((s) => s.id)).toEqual(['s2']);
    });

    it('restores the source on failure', () => {
      store.deleteSource('s1');
      httpTesting
        .expectOne('/api/sources/s1')
        .flush({ message: 'boom' }, { status: 500, statusText: 'Server Error' });

      expect(store.sources().map((s) => s.id)).toEqual(['s1', 's2']);
      expect(store.error()).toBeTruthy();
    });
  });
});
