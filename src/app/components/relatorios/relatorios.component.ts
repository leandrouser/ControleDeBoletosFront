import { CommonModule } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  OnInit,
  computed,
  effect,
  inject,
  signal
} from '@angular/core';
import {
  RelatoriosService,
  Relatorio,
  ReportDateFilter,
  ReportPeriod
} from '../../services/relatorios.service';
import { Category, CategoriesService } from '../../services/category.service';
import { YearSelectionService } from '../../services/year-selection.service';

const REPORT_PERIODS: ReportPeriod[] = ['dia', 'semana', 'mes'];
const PERIOD_LABELS: Record<ReportPeriod, string> = {
  dia: 'dia',
  semana: 'semana',
  mes: 'mês'
};

@Component({
  selector: 'app-relatorios',
  imports: [CommonModule],
  templateUrl: './relatorios.component.html',
  styleUrls: ['./relatorios.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class RelatoriosComponent implements OnInit {
  private readonly pageSize = 10;
  private readonly relatoriosService = inject(RelatoriosService);
  private readonly categoriesService = inject(CategoriesService);
  private readonly yearSelection = inject(YearSelectionService);
  private lastLoadedFilters: ReportDateFilter | null = null;
  private reportRequestId = 0;
  private lastYear = this.yearSelection.year();
  private readonly yearChanged = effect(() => {
    const year = this.yearSelection.year();
    if (year === this.lastYear) return;
    this.lastYear = year;
    const current = this.activeFilters();
    const fromDay = current.dueFrom?.slice(5) ?? '01-01';
    const toDay = current.dueTo?.slice(5) ?? '12-31';
    if (this.dateFrom()) this.dateFrom.set(`${year}-${this.dateFrom().slice(5)}`);
    if (this.dateTo()) this.dateTo.set(`${year}-${this.dateTo().slice(5)}`);
    this.loadFilters({
      dueFrom: `${year}-${fromDay}`,
      dueTo: `${year}-${toDay}`,
      paymentFrom: `${year}-01-01`,
      paymentTo: `${year}-12-31`,
      categoryId: current.categoryId,
      status: current.status
    });
  });
  readonly relatorio = signal<Relatorio | null>(null);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly dateFrom = signal('');
  readonly dateTo = signal('');
  readonly filterError = signal<string | null>(null);
  readonly activeFilters = signal<ReportDateFilter>({
    dueFrom: `${this.yearSelection.year()}-01-01`,
    dueTo: `${this.yearSelection.year()}-12-31`,
    paymentFrom: `${this.yearSelection.year()}-01-01`,
    paymentTo: `${this.yearSelection.year()}-12-31`
  });
  readonly categories = signal<Category[]>([]);
  readonly categoryId = signal('');
  readonly status = signal<'TODOS' | 'PENDING' | 'PAID' | 'CANCELED'>('TODOS');
  readonly period = signal<ReportPeriod>('dia');
  readonly periodLabel = computed(() => PERIOD_LABELS[this.period()]);
  readonly nextPeriodLabel = computed(() => {
    const index = REPORT_PERIODS.indexOf(this.period());
    return PERIOD_LABELS[REPORT_PERIODS[(index + 1) % REPORT_PERIODS.length]];
  });
  readonly periodTotal = computed(
    () => this.relatorio()?.totaisPorPeriodo[this.period()] ?? 0
  );
  readonly currentPage = signal(1);
  readonly totalPages = computed(() =>
    Math.max(1, this.relatorio()?.billetsTotalPages ?? 1)
  );
  readonly firstVisibleBillet = computed(() =>
    (this.relatorio()?.billetsTotalElements ?? 0) ? (this.currentPage() - 1) * this.pageSize + 1 : 0
  );
  readonly lastVisibleBillet = computed(() =>
    Math.min(this.currentPage() * this.pageSize, this.relatorio()?.billetsTotalElements ?? 0)
  );

  ngOnInit(): void {
    this.categoriesService.getAll().subscribe({
      next: (categories) => this.categories.set(categories),
      error: (error: unknown) => console.error('Erro ao carregar categorias:', error)
    });
    this.loadRelatorio();
  }

  onDateFromChange(event: Event): void {
    this.dateFrom.set((event.target as HTMLInputElement).value);
  }

  onDateToChange(event: Event): void {
    this.dateTo.set((event.target as HTMLInputElement).value);
  }

  applyFilters(event: Event): void {
    event.preventDefault();

    const year = this.yearSelection.year();
    const dueFrom = this.dateFrom() || `${year}-01-01`;
    const dueTo = this.dateTo() || `${year}-12-31`;
    if (dueFrom && dueTo && dueFrom > dueTo) {
      this.filterError.set('A data inicial deve ser anterior ou igual à data final.');
      return;
    }

    this.filterError.set(null);
    if (dueFrom.slice(0, 4) !== String(year) || dueTo.slice(0, 4) !== String(year)) {
      this.filterError.set(`As datas devem pertencer ao ano ${year}.`);
      return;
    }
    this.loadFilters({
      dueFrom,
      dueTo,
      paymentFrom: `${year}-01-01`,
      paymentTo: `${year}-12-31`,
      categoryId: this.categoryId() ? Number(this.categoryId()) : undefined,
      status: this.status()
    });
  }

  clearFilters(): void {
    this.dateFrom.set('');
    this.dateTo.set('');
    this.categoryId.set('');
    this.status.set('TODOS');
    this.filterError.set(null);
    const year = this.yearSelection.year();
    this.loadFilters({
      dueFrom: `${year}-01-01`,
      dueTo: `${year}-12-31`,
      paymentFrom: `${year}-01-01`,
      paymentTo: `${year}-12-31`
    });
  }

  cyclePeriod(): void {
    const index = REPORT_PERIODS.indexOf(this.period());
    this.period.set(REPORT_PERIODS[(index + 1) % REPORT_PERIODS.length]);
  }

  changePage(page: number): void {
    if (page < 1 || page > this.totalPages()) return;
    this.currentPage.set(page);
    this.loadRelatorio();
  }

  loadRelatorio(): void {
    const requestId = ++this.reportRequestId;
    const filters = this.activeFilters();
    this.loading.set(true);
    this.error.set(null);

    this.relatoriosService.getRelatorio(filters, this.currentPage() - 1, this.pageSize).subscribe({
      next: (data) => {
        if (requestId !== this.reportRequestId) return;
        this.relatorio.set(data);
        this.lastLoadedFilters = filters;
        this.loading.set(false);
      },
      error: (error: unknown) => {
        if (requestId !== this.reportRequestId) return;
        console.error('Erro ao carregar relatório:', error);
        this.error.set('Não foi possível carregar o relatório. Tente novamente.');
        this.loading.set(false);
      }
    });
  }

  private loadFilters(filters: ReportDateFilter): void {
    this.activeFilters.set(filters);
    if (this.lastLoadedFilters && this.sameFilters(filters, this.lastLoadedFilters)) {
      this.error.set(null);
      return;
    }
    this.currentPage.set(1);
    this.loadRelatorio();
  }

  private sameFilters(a: ReportDateFilter, b: ReportDateFilter): boolean {
    return a.dueFrom === b.dueFrom && a.dueTo === b.dueTo &&
      a.paymentFrom === b.paymentFrom && a.paymentTo === b.paymentTo &&
      a.categoryId === b.categoryId && a.status === b.status;
  }
}
