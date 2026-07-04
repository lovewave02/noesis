import { TestBed } from '@angular/core/testing';
import { ImporterTypeBadgeComponent } from './importer-type-badge';

describe('ImporterTypeBadgeComponent', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ImporterTypeBadgeComponent],
    }).compileComponents();
  });

  function create(type: string) {
    const fixture = TestBed.createComponent(ImporterTypeBadgeComponent);
    fixture.componentRef.setInput('type', type);
    fixture.detectChanges();
    return (fixture.nativeElement as HTMLElement).textContent?.trim();
  }

  it.each([
    ['llmstxt', 'LLMs.txt'],
    ['llmstxt-meta', 'LLMs.txt (Meta)'],
    ['llmstxt-crawl', 'LLMs.txt (Crawl)'],
    ['crawler', 'Crawler'],
    ['npm-readme', 'NPM README'],
    ['openapi', 'OpenAPI'],
    ['github', 'GitHub'],
    ['azuredevops', 'Azure DevOps'],
  ])('maps importer type %s to label %s', (type, label) => {
    expect(create(type)).toBe(label);
  });

  it('falls back to the raw type for unknown importers', () => {
    expect(create('something-new')).toBe('something-new');
  });
});
