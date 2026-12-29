import { CommonModule, CurrencyPipe, DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, ElementRef, OnInit, computed, effect, inject, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AbstractControl, FormArray, FormBuilder, FormControl, FormGroup, ReactiveFormsModule, ValidationErrors, Validators } from '@angular/forms';
import { EMPTY, concatMap, expand, from, map, merge, reduce, tap, toArray } from 'rxjs';
import { Billets, BilletsService, BilletsSummary, BilletWeek, Page } from '../../services/billets.service';
import { CategoryDialogComponent } from '../category-dialog/category-dialog';
import { BarcodeScannerComponent } from '../barcode-scanner/barcode-scanner.component';
import { ParsedBillets, parseBilletsCode } from '../../utils/barcode';
import { Category, CategoriesService } from '../../services/category.service';
import { YearSelectionService } from '../../services/year-selection.service';
import { BeneficiariosService } from '../../services/beneficiarios.service';

type StatusKey = 'pendente' | 'pago' | 'vencido';
type StatusFilter = 'todos' | StatusKey;
type FieldName = 'dueDate' | 'amount' | 'categoryId';
type InstallmentSchedule = 'none' | '15-days' | '30-days' | 'monthly';
type InstallmentForm = FormGroup<{
  dueDate: FormControl<string>;
  amount: FormControl<number | null>;
  barcode: FormControl<string>;
}>;

interface Row {
  billets: Billets;
  beneficiary: string;
  category: string;
  due: Date | null;
  status: StatusKey;
  statusLabel: string;
  statusClass: string;
}

function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function parseDate(value: string | undefined | null): Date | null {
  if (!value) return null;
  const d = new Date(`${value.slice(0, 10)}T00:00:00`);
  return isNaN(d.getTime()) ? null : d;
}

function toIso(d: Date): string {
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

function barcodeValidator(control: AbstractControl): ValidationErrors | null {
  const value = String(control.value ?? '').trim();
  if (!value) return null;
  const result = parseBilletsCode(value);
  return result.ok ? null : { barcode: result.error };
}

@Component({
  selector: 'app-billets',
  standalone: true,
  imports: [
    CommonModule,
    ReactiveFormsModule,
    BarcodeScannerComponent,
    CategoryDialogComponent,
    CurrencyPipe,
    DatePipe
  ],
  templateUrl: './billets.component.html',
  styleUrls: ['./billets.component.scss']
})
export class BilletsComponent implements OnInit {
  private billetsService = inject(BilletsService);
  private beneficiariosService = inject(BeneficiariosService);
  private categoriesService = inject(CategoriesService);
  private yearSelection = inject(YearSelectionService);
  readonly categories = signal<Category[]>([]);
  readonly beneficiaries = signal<string[]>([]);
  readonly beneficiariesLoading = signal(false);
  private fb = inject(FormBuilder);
  private destroyRef = inject(DestroyRef);

  private formDialog = viewChild.required<ElementRef<HTMLDialogElement>>('formDialog');
  private deleteDialog = viewChild.required<ElementRef<HTMLDialogElement>>('deleteDialog');
  private scanner = viewChild.required(BarcodeScannerComponent);
  private categoryDialog = viewChild.required(CategoryDialogComponent);
  private scannerTarget: 'main' | number = 'main';

  readonly supplierName = signal('');
  readonly supplierCategoryId = signal<number | null>(null);
  readonly editingCategory = signal(false);
  readonly loadingCategory = signal(false);
  private categoryRequestId = 0;

  readonly supplierCategoryName = computed(() =>
    this.categories().find(c => c.id === this.supplierCategoryId())?.name ?? 'Carregando...'
  );

  readonly pageSize = 10;

  readonly tabs: { key: StatusFilter; label: string }[] = [
    { key: 'todos', label: 'Todos' },
    { key: 'pendente', label: 'Pendentes' },
    { key: 'vencido', label: 'Vencidos' },
    { key: 'pago', label: 'Pagos' }
  ];

  readonly billets = signal<Billets[]>([]);
  readonly loading = signal(false);
  readonly pageLoading = signal(false);
  readonly tablePageError = signal<string | null>(null);
  readonly error = signal<string | null>(null);
  readonly paymentNotice = signal<{ type: 'success' | 'error'; message: string } | null>(null);

  readonly weekPage = signal<Page<BilletWeek> | null>(null);
  readonly weekLoading = signal(false);
  readonly weekError = signal<string | null>(null);
  readonly weekItems = computed(() => this.weekPage()?.content ?? []);
  readonly weekPageTotal = computed(() =>
    this.weekItems().reduce((sum, b) => sum + b.amount, 0)
  );
  readonly selectedWeek = signal<Map<number, number>>(new Map());
  readonly selectedMain = signal<Map<number, number>>(new Map());
  readonly selectedWeekTotal = computed(() => [...this.selectedWeek().values()].reduce((sum, amount) => sum + amount, 0));
  readonly selectedMainTotal = computed(() => [...this.selectedMain().values()].reduce((sum, amount) => sum + amount, 0));

  readonly categoriesLoading = signal(true);
  readonly categoriesError = signal<string | null>(null);
  readonly saving = signal(false);
  readonly formError = signal<string | null>(null);
  readonly installmentBatchFailed = signal(false);
  readonly maxInstallments = 12;

  readonly installmentSchedules: { key: InstallmentSchedule; label: string }[] = [
    { key: 'none', label: 'Não parcelar' },
    { key: '15-days', label: 'A cada 15 dias' },
    { key: '30-days', label: 'A cada 30 dias' },
    { key: 'monthly', label: 'No mesmo dia dos meses seguintes' }
  ];

  readonly search = signal('');
  readonly statusFilter = signal<StatusFilter>('pendente');
  readonly categoryFilter = signal<number | null>(null);
  readonly selectedYear = this.yearSelection.year;
  readonly page = signal(1);
  private lastYear = this.selectedYear();

  private readonly yearChanged = effect(() => {
    const year = this.selectedYear();
    if (year === this.lastYear) return;
    this.lastYear = year;
    this.selectedMain.set(new Map());
    this.selectedWeek.set(new Map());
    this.page.set(1);
    this.load();
    this.loadSummary();
    this.loadWeek();
  });

  readonly editing = signal<Billets | null>(null);
  readonly toDelete = signal<Row | null>(null);

  readonly parsed = signal<ParsedBillets | null>(null);
  readonly beneficiaryAuto = signal<string | null>(null);
  readonly lookingUp = signal(false);
  readonly editingName = signal(false);
  readonly copied = signal(false);
  readonly copiedBarcodeId = signal<number | null>(null);
  readonly copyError = signal<string | null>(null);

  readonly mainPage = signal<Page<Billets> | null>(null);
  private loadRequestId = 0;
  private weekRequestId = 0;
  private summaryRequestId = 0;

  readonly summary = signal<BilletsSummary>({
    todos: 0,
    pendente: 0,
    vencido: 0,
    pago: 0,
    openTotal: 0
  });

  readonly form = this.fb.group({
    barcode: ['', (c: AbstractControl): ValidationErrors | null =>
    c.value && c.value === this.editing()?.barcode ? null : barcodeValidator(c)],
    dueDate: ['', Validators.required],
    amount: [null as number | null, [Validators.required, Validators.min(0.01)]],
    installmentSchedule: ['none' as InstallmentSchedule],
    installmentCount: [2],
    beneficiary: [''],
    categoryId: [null as number | null, Validators.required],
    status: ['pendente'],
    paymentDate: ['']
  });
  readonly installmentDetails = new FormArray<InstallmentForm>([]);

  readonly rows = computed<Row[]>(() => {
    const cat = new Map(this.categories().map((o) => [o.id, o.name]));
    const today = startOfDay(new Date());
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);

    return this.billets().map((b): Row => {
      const due = parseDate(b.dueDate);

      const status: StatusKey =
        b.status === 'PAID'
          ? 'pago'
          : due && due < today
            ? 'vencido'
            : 'pendente';
      const dueToday = due?.getTime() === today.getTime();
      const dueTomorrow = due?.getTime() === tomorrow.getTime();
      const statusLabel =
        status === 'pago'
          ? 'Pago'
          : status === 'vencido'
            ? 'Vencido'
            : dueToday
              ? 'Vence hoje'
              : dueTomorrow
                ? 'Vence amanhã'
                : 'A vencer';
      const statusClass =
        status === 'pago'
          ? 'badge-pago'
          : status === 'vencido'
            ? 'badge-vencido'
            : dueToday
              ? 'badge-vence-hoje'
              : dueTomorrow
                ? 'badge-vence-amanha'
                : 'badge-a-vencer';

      return {
        billets: b,
        beneficiary: b.beneficiary?.trim() || 'N/A',
        category: b.categoryId == null
          ? 'N/A'
          : cat.get(b.categoryId) ?? 'N/A',
        due,
        status,
        statusLabel,
        statusClass
      };
    });
  });

  readonly counts = computed(() => this.summary());

  readonly filtered = computed(() => this.rows());

  readonly openTotal = computed(() => this.summary().openTotal);

  readonly totalPages = computed(() =>
    Math.max(1, this.mainPage()?.totalPages ?? 1)
  );

  readonly paged = computed(() => this.rows());

  isSelected(selection: 'week' | 'main', id: number | undefined): boolean {
    return id != null && (selection === 'week' ? this.selectedWeek() : this.selectedMain()).has(id);
  }

  toggleSelected(selection: 'week' | 'main', id: number | undefined, amount: number, checked: boolean): void {
    if (id == null) return;
    const target = selection === 'week' ? this.selectedWeek : this.selectedMain;
    const next = new Map(target());
    if (checked) next.set(id, amount);
    else next.delete(id);
    target.set(next);
  }

  allVisibleSelected(selection: 'week' | 'main'): boolean {
    const visible = selection === 'week' ? this.weekItems() : this.paged().map(row => row.billets);
    const selected = selection === 'week' ? this.selectedWeek() : this.selectedMain();
    return visible.length > 0 && visible.every(item => item.id != null && selected.has(item.id));
  }

  toggleVisible(selection: 'week' | 'main', checked: boolean): void {
    const target = selection === 'week' ? this.selectedWeek : this.selectedMain;
    const visible = selection === 'week' ? this.weekItems() : this.paged().map(row => row.billets);
    const next = new Map(target());
    for (const item of visible) {
      if (item.id == null) continue;
      if (checked) next.set(item.id, item.amount);
      else next.delete(item.id);
    }
    target.set(next);
  }

  clearSelection(selection: 'week' | 'main'): void {
    if (selection === 'week') this.selectedWeek.set(new Map());
    else this.selectedMain.set(new Map());
  }

  readonly rangeLabel = computed(() => {
    const data = this.mainPage();

    if (!data || data.totalElements === 0) {
      return '0 resultados';
    }

    const start = data.number * data.size + 1;
    const end = Math.min(
      start + data.content.length - 1,
      data.totalElements
    );

    return `${start}–${end} de ${data.totalElements}`;
  });

  ngOnInit(): void {
    merge(
      this.form.controls.installmentSchedule.valueChanges,
      this.form.controls.installmentCount.valueChanges,
      this.form.controls.dueDate.valueChanges,
      this.form.controls.amount.valueChanges
    )
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.syncInstallmentDetails());

    this.loadCategories();
    this.loadBeneficiaries();
    this.load();
    this.loadSummary();
    this.loadWeek();
  }

  load(tableOnly = false, requestedPage = this.page()): void {
    const requestId = ++this.loadRequestId;
    if (tableOnly) {
      this.pageLoading.set(true);
      this.tablePageError.set(null);
    } else {
      this.pageLoading.set(false);
      this.tablePageError.set(null);
      this.loading.set(true);
      this.error.set(null);
    }

    const filter = {
      q: this.search().trim() || undefined,
      categoryId: this.categoryFilter() ?? undefined,
      dueFrom: `${this.selectedYear()}-01-01`,
      dueTo: `${this.selectedYear()}-12-31`,
      status:
        this.statusFilter() === 'pago'
          ? 'PAID' as const
          : this.statusFilter() === 'pendente'
            ? 'PENDING' as const
            : undefined,
      overdue: this.statusFilter() === 'vencido'
        ? true
        : undefined
    };

    this.billetsService.getAll(
      filter,
      requestedPage - 1,
      this.pageSize
    ).subscribe({
      next: (data) => {
        if (requestId !== this.loadRequestId) return;
        if (
          !data.content.length &&
          data.totalElements > 0 &&
          data.number > 0
        ) {
          this.load(tableOnly, data.totalPages);
          return;
        }

        this.mainPage.set(data);
        this.billets.set(data.content);
        this.page.set(data.number + 1);
        if (tableOnly) this.pageLoading.set(false);
        else this.loading.set(false);
      },
      error: (err) => {
        if (requestId !== this.loadRequestId) return;
        console.error('Erro ao carregar boletos:', err);
        if (tableOnly) {
          this.tablePageError.set('Não foi possível carregar esta página.');
          this.pageLoading.set(false);
          return;
        }
        this.error.set('Não foi possível carregar os boletos.');
        this.loading.set(false);
      }
    });
  }

  loadWeek(page = 0): void {
    const requestId = ++this.weekRequestId;
    this.weekLoading.set(true);
    this.weekError.set(null);

    this.billetsService.getDueThisWeek(this.selectedYear(), page).subscribe({
      next: (data) => {
        if (requestId !== this.weekRequestId) return;
        if (!data.content.length && data.number > 0) {
          this.loadWeek(data.number - 1);
          return;
        }
        this.weekPage.set(data);
        this.weekLoading.set(false);
      },
      error: (err) => {
        if (requestId !== this.weekRequestId) return;
        console.error('Erro ao carregar boletos da semana:', err);
        this.weekError.set('Não foi possível carregar os boletos da semana.');
        this.weekLoading.set(false);
      }
    });
  }

  private reload(): void {
    this.load();
    this.loadSummary();
    this.loadWeek(this.weekPage()?.number ?? 0);
  }

  loadCategories(): void {
    this.categoriesLoading.set(true);
    this.categoriesError.set(null);
    this.categoriesService.getAll().subscribe({
      next: (categories) => {
        this.categories.set(categories);
        this.categoriesLoading.set(false);
      },
      error: (err) => {
        console.error('Erro ao carregar categorias:', err);
        this.categoriesError.set('Não foi possível carregar as categorias.');
        this.categoriesLoading.set(false);
      }
    });
  }

  private loadBeneficiaries(): void {
    this.beneficiariesLoading.set(true);
    this.beneficiariosService.buscar('', 0, 500).pipe(
      expand(page => page.last ? EMPTY : this.beneficiariosService.buscar('', page.number + 1, 500)),
      reduce((all, page) => all.concat(page.content.map(beneficiary => beneficiary.name)), [] as string[])
    ).subscribe({
      next: names => {
        this.beneficiaries.set([...new Set(names.map(name => name.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR')));
        this.beneficiariesLoading.set(false);
      },
      error: err => {
        console.error('Erro ao carregar beneficiários:', err);
        this.beneficiaries.set([]);
        this.beneficiariesLoading.set(false);
      }
    });
  }

  weekNext(): void {
    const p = this.weekPage();
    if (p && !p.last) this.loadWeek(p.number + 1);
  }

  weekPrevious(): void {
    const p = this.weekPage();
    if (p && !p.first) this.loadWeek(p.number - 1);
  }

  urgencyClass(b: BilletWeek): string {
    if (b.daysUntilDue < 0) return 'overdue';
    if (b.daysUntilDue === 0) return 'today';
    if (b.daysUntilDue === 1) return 'tomorrow';
    return '';
  }

  urgencyBadgeClass(b: BilletWeek): string {
    if (b.daysUntilDue < 0) return 'badge-vencido';
    if (b.daysUntilDue === 0) return 'badge-vence-hoje';
    if (b.daysUntilDue === 1) return 'badge-vence-amanha';
    return 'badge-a-vencer';
  }

  urgencyLabel(b: BilletWeek): string {
    if (b.daysUntilDue < 0) return 'Vencido';
    if (b.daysUntilDue === 0) return 'Vence hoje';
    if (b.daysUntilDue === 1) return 'Vence amanhã';
    return `Em ${b.daysUntilDue} dias`;
  }

  weekActionRow(b: BilletWeek): Row {
    const status: StatusKey =
      b.status === 'PAID'
        ? 'pago'
        : b.daysUntilDue < 0
          ? 'vencido'
          : 'pendente';
    const statusClass =
      status === 'pago'
        ? 'badge-pago'
        : status === 'vencido'
          ? 'badge-vencido'
          : b.daysUntilDue === 0
            ? 'badge-vence-hoje'
            : b.daysUntilDue === 1
              ? 'badge-vence-amanha'
              : 'badge-a-vencer';

    return {
      billets: {
        id: b.id,
        barcode: b.barcode,
        beneficiary: b.beneficiary,
        installmentNumber: b.installmentNumber,
        installmentCount: b.installmentCount,
        dueDate: b.dueDate,
        amount: b.amount,
        categoryId: b.categoryId,
        status: b.status
      },
      beneficiary: b.beneficiary?.trim() || 'N/A',
      category: b.categoryName,
      due: parseDate(b.dueDate),
      status,
      statusLabel: status === 'pago' ? 'Pago' : this.urgencyLabel(b),
      statusClass
    };
  }

  onSearch(value: string): void {
    this.search.set(value);
    this.page.set(1);
    this.load();
    this.loadSummary();
  }

  onStatus(value: StatusFilter): void {
    this.statusFilter.set(value);
    this.page.set(1);
    this.load();
  }

  onCategory(value: string): void {
    this.categoryFilter.set(value ? Number(value) : null);
    this.page.set(1);
    this.load();
    this.loadSummary();
  }

  goTo(p: number): void {
    const nextPage = Math.min(
      Math.max(1, p),
      this.totalPages()
    );

    if (nextPage === this.page()) return;

    this.load(true, nextPage);
  }

  openForm(row?: Row): void {
    const b = row?.billets ?? null;
    this.editing.set(b);
    this.formError.set(null);
    this.installmentBatchFailed.set(false);
    this.parsed.set(null);
    this.copied.set(false);
    this.lookingUp.set(false);

    this.form.reset({
      barcode: '',
      dueDate: b?.dueDate?.slice(0, 10) ?? toIso(new Date()),
      amount: b?.amount ?? null,
      installmentSchedule: 'none',
      installmentCount: 2,
      beneficiary: '',
      categoryId: b?.categoryId ?? null,
      status: b?.status === 'PAID' ? 'pago' : 'pendente',
      paymentDate: b?.paymentDate?.slice(0, 10) ?? ''
    });

    this.beneficiaryAuto.set(b?.beneficiary?.trim() || null);
    this.editingName.set(false);

    this.clearSupplierCategory();
    if (b) {
      this.supplierName.set(b.beneficiary?.trim() ?? '');
      this.supplierCategoryId.set(b.categoryId ?? null);
      this.form.controls.categoryId.setValue(b.categoryId ?? null);
    }

    if (b?.barcode) {
      const parsed = this.applyCode(b.barcode, false);
      this.form.controls.barcode.setValue(parsed?.linha ?? b.barcode);
    }

    this.formDialog().nativeElement.showModal();
  }

  closeForm(): void {
    this.formDialog().nativeElement.close();
  }

  save(): void {
    if (this.lookingUp() || this.loadingCategory()) return;

    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }

    const v = this.form.getRawValue();
    const current = this.editing();
    const installmentSchedule = v.installmentSchedule ?? 'none';
    const installmentCount = v.installmentCount ?? 1;

    if (
      !current &&
      installmentSchedule !== 'none' &&
      (!Number.isInteger(installmentCount) ||
        installmentCount < 2 ||
        installmentCount > this.maxInstallments)
    ) {
      this.form.controls.installmentCount.markAsTouched();
      this.formError.set(`Informe entre 2 e ${this.maxInstallments} parcelas.`);
      return;
    }

    if (
      !current &&
      installmentSchedule !== 'none' &&
      (this.installmentDetails.length !== installmentCount - 1 ||
        this.installmentDetails.invalid)
    ) {
      this.installmentDetails.markAllAsTouched();
      this.formError.set('Preencha uma data e um valor válidos para cada parcela e confira os códigos de barras.');
      return;
    }

    const usingAuto = !!this.beneficiaryAuto() && !this.editingName();
    const name = (usingAuto ? this.beneficiaryAuto() : v.beneficiary)?.trim();

    if (!name) {
      this.form.controls.beneficiary.markAsTouched();
      return;
    }

    const paid = v.status === 'pago';
    const code = v.barcode ? parseBilletsCode(v.barcode) : null;

    const payload: Billets = {
      barcode: code && code.ok
        ? code.data.barcode
        : current?.barcode && v.barcode === current.barcode ? current.barcode : undefined,
      dueDate: v.dueDate!,
      amount: Number(v.amount),
      beneficiary: name,
      installmentNumber: current?.installmentNumber,
      installmentCount: current?.installmentCount,
      categoryId: this.form.controls.categoryId.dirty ? v.categoryId! : undefined,
      status: paid ? 'PAID' : 'PENDING',
      paymentDate: paid ? v.paymentDate || toIso(new Date()) : undefined
    };

    let payloads = [payload];
    if (!current && installmentSchedule !== 'none') {
      payloads = [
        {
          ...payload,
          installmentNumber: 1,
          installmentCount
        },
        ...this.installmentDetails.getRawValue().map((detail, index) => {
          const enteredBarcode = detail.barcode.trim();
          const parsedBarcode = enteredBarcode ? parseBilletsCode(enteredBarcode) : null;
          return {
            ...payload,
            installmentNumber: index + 2,
            installmentCount,
            barcode: parsedBarcode?.ok ? parsedBarcode.data.barcode : undefined,
            dueDate: detail.dueDate,
            amount: Number(detail.amount),
            status: 'PENDING' as const,
            paymentDate: undefined
          };
        })
      ];

      }

    let createdCount = 0;
    const request$ =
      current?.id != null
        ? this.billetsService.update(current.id, payload).pipe(map(() => undefined))
        : from(payloads).pipe(
            concatMap((installment) =>
              this.billetsService.create(installment).pipe(tap(() => createdCount++))
            ),
            toArray(),
            map(() => undefined)
          );

    this.saving.set(true);
    this.formError.set(null);
    request$.subscribe({
      next: () => {
        this.saving.set(false);
        this.closeForm();
        this.reload();
      },
      error: (err: unknown) => {
        console.error('Erro ao salvar boleto:', err);
        this.saving.set(false);
        if (!current && createdCount > 0) {
          const message = `Foram criadas ${createdCount} de ${payloads.length} parcelas. As restantes não foram salvas; confira a lista antes de tentar novamente.`;
          this.installmentBatchFailed.set(true);
          this.formError.set(message);
          this.reload();
          this.error.set(message);
          return;
        }
        const known =
          err instanceof HttpErrorResponse &&
          (err.status === 400 || err.status === 409);
        this.formError.set(
          (known && typeof err.error?.message === 'string' && err.error.message) ||
            'Não foi possível salvar o boleto. Confira os dados e tente novamente.'
        );
      }
    });
  }

  installmentCountInvalid(): boolean {
    const count = this.form.controls.installmentCount.value;
    return this.form.controls.installmentSchedule.value !== 'none' &&
      (count == null || !Number.isInteger(count) || count < 2 || count > this.maxInstallments);
  }

  private syncInstallmentDetails(): void {
    const schedule = this.form.controls.installmentSchedule.value ?? 'none';
    if (this.editing() || schedule === 'none') {
      this.installmentDetails.clear();
      return;
    }

    const rawCount = this.form.controls.installmentCount.value;
    const count = Math.min(
      this.maxInstallments,
      Math.max(2, typeof rawCount === 'number' && Number.isInteger(rawCount) ? rawCount : 2)
    );
    const futureCount = count - 1;

    while (this.installmentDetails.length < futureCount) {
      this.installmentDetails.push(this.createInstallmentDetail('', null));
    }
    while (this.installmentDetails.length > futureCount) {
      this.installmentDetails.removeAt(this.installmentDetails.length - 1);
    }

    const dueDates = this.buildInstallmentDates(
      this.form.controls.dueDate.value ?? '',
      schedule,
      count
    );
    const amount = this.form.controls.amount.value;
    this.installmentDetails.controls.forEach((installment, index) => {
      if (installment.controls.dueDate.pristine) {
        installment.controls.dueDate.setValue(dueDates?.[index + 1] ?? '', { emitEvent: false });
      }
      if (installment.controls.amount.pristine) {
        installment.controls.amount.setValue(amount, { emitEvent: false });
      }
    });
  }

  private createInstallmentDetail(dueDate: string, amount: number | null): InstallmentForm {
    return new FormGroup({
      dueDate: new FormControl(dueDate, {
        nonNullable: true,
        validators: [Validators.required]
      }),
      amount: new FormControl<number | null>(amount, {
        validators: [Validators.required, Validators.min(0.01)]
      }),
      barcode: new FormControl('', {
        nonNullable: true,
        validators: [barcodeValidator]
      })
    });
  }

  private buildInstallmentDates(
    firstDueDate: string,
    schedule: InstallmentSchedule,
    count: number
  ): string[] | null {
    const firstDate = parseDate(firstDueDate);
    if (!firstDate) return null;

    return Array.from({ length: count }, (_, index) => {
      const dueDate = new Date(firstDate);
      if (schedule === '15-days') {
        dueDate.setDate(dueDate.getDate() + 15 * index);
      } else if (schedule === '30-days') {
        dueDate.setDate(dueDate.getDate() + 30 * index);
      } else if (schedule === 'monthly') {
        const month = new Date(firstDate.getFullYear(), firstDate.getMonth() + index, 1);
        const lastDay = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
        month.setDate(Math.min(firstDate.getDate(), lastDay));
        dueDate.setTime(month.getTime());
      }

      return toIso(dueDate);
    });
  }

  fieldInvalid(name: FieldName): boolean {
    const c = this.form.controls[name];
    return c.invalid && (c.touched || c.dirty);
  }

  openScanner(): void {
    this.scannerTarget = 'main';
    void this.scanner().open();
  }

  openInstallmentScanner(index: number): void {
    this.scannerTarget = index;
    void this.scanner().open();
  }

  onBarcodeInput(value: string): void {
    this.applyCode(value);
  }

  onInstallmentBarcodeInput(index: number, value: string): void {
    this.applyInstallmentCode(index, value);
  }

  onScanned(code: string): void {
    if (this.scannerTarget !== 'main') {
      const target = this.scannerTarget;
      this.scannerTarget = 'main';
      this.applyInstallmentCode(target, code, true);
      return;
    }

    const control = this.form.controls.barcode;
    control.setValue(code);
    control.markAsDirty();
    control.markAsTouched();
    const parsed = this.applyCode(code);
    if (parsed) control.setValue(parsed.linha);
  }

  async copyCode(): Promise<void> {
    const p = this.parsed();
    if (!p) return;
    try {
      await navigator.clipboard.writeText(p.linha.replace(/\D/g, ''));
      this.copied.set(true);
      setTimeout(() => this.copied.set(false), 2000);
    } catch {
      this.formError.set('Não foi possível copiar. Selecione o código e copie manualmente.');
    }
  }

  async copyBarcode(row: Row): Promise<void> {
    const barcode = row.billets.barcode;
    if (!barcode) return;

    try {
      await navigator.clipboard.writeText(barcode);
      this.copyError.set(null);
      this.copiedBarcodeId.set(row.billets.id ?? null);
      setTimeout(() => {
        if (this.copiedBarcodeId() === row.billets.id) this.copiedBarcodeId.set(null);
      }, 2000);
    } catch (err) {
      console.error('Erro ao copiar código de barras:', err);
      this.copyError.set('Não foi possível copiar o código de barras. Tente novamente.');
    }
  }

  private applyCode(value: string, fill = true): ParsedBillets | null {
    const result = parseBilletsCode(value);

    if (!result.ok) {
      this.parsed.set(null);
      if (fill && (this.beneficiaryAuto() || this.lookingUp())) this.resetBeneficiary();
      return null;
    }

    const data = result.data;
    const previous = this.parsed()?.barcode;

    if (fill && previous !== data.barcode) {
      const f = this.form.controls;
      this.form.patchValue({
        dueDate: data.vencimento ?? f.dueDate.value,
        amount: data.valor ?? f.amount.value
      });
      this.parsed.set(data);
      this.lookupBeneficiary(data.barcode);
    }

    this.parsed.set(data);
    return data;
  }

  private applyInstallmentCode(index: number, value: string, markFromScanner = false): ParsedBillets | null {
    const installment = this.installmentDetails.at(index);
    if (!installment) return null;

    const result = parseBilletsCode(value);
    if (!result.ok) return null;

    const data = result.data;
    installment.controls.barcode.setValue(markFromScanner ? data.linha : value);
    installment.controls.barcode.markAsDirty();
    installment.controls.barcode.markAsTouched();

    if (data.vencimento) {
      installment.controls.dueDate.setValue(data.vencimento);
      installment.controls.dueDate.markAsDirty();
    }
    if (data.valor !== null) {
      installment.controls.amount.setValue(data.valor);
      installment.controls.amount.markAsDirty();
    }

    return data;
  }

  startEditName(): void {
    this.form.patchValue({ beneficiary: this.beneficiaryAuto() ?? '' });
    this.editingName.set(true);
  }

  invalidName(): boolean {
    const c = this.form.controls.beneficiary;
    return c.touched && !c.value?.trim();
  }

  private resetBeneficiary(): void {
    this.beneficiaryAuto.set(null);
    this.editingName.set(false);
    this.lookingUp.set(false);
    this.form.patchValue({ beneficiary: '' });
    this.clearSupplierCategory();
  }

  private lookupBeneficiary(barcode: string): void {
    this.resetBeneficiary();
    this.lookingUp.set(true);

    this.billetsService.findBeneficiary(barcode).subscribe({
      next: (r) => {
        if (this.parsed()?.barcode !== barcode) return;
        const name = r?.beneficiary?.trim() || null;
        this.beneficiaryAuto.set(name);
        this.lookingUp.set(false);
        if (name) this.loadSupplierCategory(name);
      },
      error: () => {
        if (this.parsed()?.barcode === barcode) this.lookingUp.set(false);
      }
    });
  }

  markPaid(row: Row): void {
    const b = row.billets;
    if (b.id == null) return;
    this.paymentNotice.set(null);
    this.billetsService
      .pay(b.id)
      .subscribe({
        next: () => {
          this.paymentNotice.set({ type: 'success', message: 'Pagamento confirmado! O boleto foi marcado como pago.' });
          this.reload();
        },
        error: (err) => {
          console.error('Erro ao marcar como pago:', err);
          this.paymentNotice.set({ type: 'error', message: 'Não foi possível confirmar o pagamento. Tente novamente.' });
        }
      });
  }

  askDelete(row: Row): void {
    this.toDelete.set(row);
    this.deleteDialog().nativeElement.showModal();
  }

  cancelDelete(): void {
    this.deleteDialog().nativeElement.close();
    this.toDelete.set(null);
  }

  confirmDelete(): void {
    const id = this.toDelete()?.billets.id;
    if (id == null) return;
    this.saving.set(true);
    this.billetsService.delete(id).subscribe({
      next: () => {
        this.saving.set(false);
        this.cancelDelete();
        this.reload();
      },
      error: (err) => {
        console.error('Erro ao excluir billet:', err);
        this.saving.set(false);
        this.error.set('Não foi possível excluir o billet.');
        this.cancelDelete();
      }
    });
  }

  openCategoryDialog(): void {
    this.categoryDialog().open();
  }

  onCategorySaved(created: Category): void {
    this.editingCategory.set(true);
    this.categories.update((list) => [...list, created]);
    this.categoriesError.set(null);
    this.form.controls.categoryId.setValue(created.id ?? null);
    this.form.controls.categoryId.markAsDirty();
  }

  loadSummary(): void {
    const requestId = ++this.summaryRequestId;
    const year = this.selectedYear();
    const filter = {
      q: this.search().trim() || undefined,
      categoryId: this.categoryFilter() ?? undefined,
      dueFrom: `${year}-01-01`,
      dueTo: `${year}-12-31`
    };
    this.billetsService.getAll(filter, 0, 500).pipe(
      expand((page) => page.last ? EMPTY : this.billetsService.getAll(filter, page.number + 1, 500)),
      reduce((all, page) => all.concat(page.content), [] as Billets[])
    ).subscribe({
      next: (data) => {
        if (requestId !== this.summaryRequestId || year !== this.selectedYear()) return;
        const today = startOfDay(new Date());
        const counts: BilletsSummary = { todos: data.length, pendente: 0, vencido: 0, pago: 0, openTotal: 0 };
        for (const billet of data) {
          if (billet.status === 'PAID') counts.pago++;
          else if (billet.status === 'PENDING') {
            if ((parseDate(billet.dueDate)?.getTime() ?? Infinity) < today.getTime()) counts.vencido++;
            else counts.pendente++;
            counts.openTotal += billet.amount;
          }
        }
        this.summary.set(counts);
      },
      error: (err) => {
        console.error('Erro ao carregar resumo dos boletos:', err);
      }
    });
  }

  loadSupplierCategory(value: string): void {
  const name = value.trim();
  if (name && name === this.supplierName()) return;

  this.clearSupplierCategory();
  if (!name) return;

  const requestId = this.categoryRequestId;
  this.supplierName.set(name);
  this.loadingCategory.set(true);

  this.billetsService.findSupplierCategory(name).subscribe({
    next: (r) => {
      if (requestId !== this.categoryRequestId) return;
      const id = r?.categoryId ?? null;
      this.supplierCategoryId.set(id);
      this.form.controls.categoryId.setValue(id);
      this.loadingCategory.set(false);
    },
    error: () => {
      if (requestId !== this.categoryRequestId) return;
      this.loadingCategory.set(false);
      this.formError.set('Não foi possível carregar a categoria do fornecedor.');
    }
  });
  }

  clearSupplierCategory(): void {
    this.categoryRequestId++;
    this.supplierName.set('');
    this.supplierCategoryId.set(null);
    this.editingCategory.set(false);
    this.loadingCategory.set(false);
    this.form.controls.categoryId.reset(null);
  }
}
