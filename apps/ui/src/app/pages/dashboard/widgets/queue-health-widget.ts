import { Component, computed, inject, signal, OnDestroy } from '@angular/core';
import { Message } from 'primeng/message';
import { of, Subscription } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { NoesisApiService } from '../../../core/services/noesis-api.service';
import type { HealthInfo } from '../../../core/models/stats.model';

const REFRESH_INTERVAL_MS = 30_000;

@Component({
  selector: 'app-queue-health-widget',
  standalone: true,
  imports: [Message],
  templateUrl: './queue-health-widget.html',
  host: { class: 'block' },
})
export class QueueHealthWidget implements OnDestroy {
  private api = inject(NoesisApiService);
  private sub: Subscription | null = null;

  protected health = signal<HealthInfo | null>(null);
  protected loading = signal(true);

  protected queue = computed(() => this.health()?.queue ?? null);

  /**
   * True when imports are queued but no worker is connected — the situation
   * that otherwise looks exactly like the "status not updating" bug.
   */
  protected workerMissing = computed(() => {
    const health = this.health();
    if (!health?.queue) return false;
    const queued = health.queue.waiting + health.queue.delayed + (health.pendingJobs ?? 0);
    return queued > 0 && health.queue.workers === 0;
  });

  protected redisUnreachable = computed(() => {
    const health = this.health();
    return health !== null && health.queue === null;
  });

  private refreshInterval: ReturnType<typeof setInterval> | null = null;

  constructor() {
    this.fetch();
    this.refreshInterval = setInterval(() => this.fetch(), REFRESH_INTERVAL_MS);
  }

  private fetch(): void {
    this.sub?.unsubscribe();
    this.sub = this.api
      .getHealth()
      .pipe(
        // A degraded server answers 503 with the same JSON body — keep it.
        catchError((err) => of((err?.error as HealthInfo | undefined) ?? null)),
      )
      .subscribe({
        next: (health) => {
          this.health.set(health);
          this.loading.set(false);
        },
      });
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
    if (this.refreshInterval) clearInterval(this.refreshInterval);
  }
}
