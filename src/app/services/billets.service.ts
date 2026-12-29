import { Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { BaseService } from './base.service';

export type BilletStatus = 'PENDING' | 'PAID' | 'CANCELED';

export interface Billets {
  id?: number;
  barcode?: string | null;
  beneficiary: string;
  installmentNumber?: number | null;
  installmentCount?: number | null;
  dueDate: string;
  amount: number;
  categoryId?: number | null;
  status: BilletStatus;
  paymentDate?: string | null;
}

export interface BilletsSummary {
  todos: number;
  pendente: number;
  vencido: number;
  pago: number;
  openTotal: number;
}

export interface BilletsFilter {
  status?: BilletStatus;
  categoryId?: number;
  dueFrom?: string;
  dueTo?: string;
  paymentFrom?: string;
  paymentTo?: string;
  dueToday?: boolean;
  overdue?: boolean;
  q?: string;
}

export interface BilletWeek {
  id: number;
  barcode: string | null;
  beneficiary: string;
  installmentNumber?: number | null;
  installmentCount?: number | null;
  dueDate: string;
  amount: number;
  status: 'PENDING' | 'PAID';
  categoryId: number;
  categoryName: string;
  daysUntilDue: number;
}

export interface Page<T> {
  content: T[];
  totalElements: number;
  totalPages: number;
  number: number;
  size: number;
  first: boolean;
  last: boolean;
}

export interface BilletsReportResponse {
  totalBillets: number;
  valorTotal: number;
  totaisPorPeriodo: { dia: number; semana: number; mes: number };
  billetsPorCategoria: { categoria: string; quantidade: number; valor: number }[];
  billetsPorStatus: { status: string; quantidade: number; valor: number }[];
  billets: {
    content: {
      id?: number;
      beneficiario: string;
      vencimento: string;
      categoria: string;
      status: string;
      valor: number;
    }[];
    totalElements: number;
    totalPages: number;
    number: number;
    size: number;
  };
}

@Injectable({
  providedIn: 'root'
})
export class BilletsService extends BaseService {

  constructor(protected override http: HttpClient) {
    super(http);
  }

  getAll(
  filter: BilletsFilter = {},
  page = 0,
  size = 10
): Observable<Page<Billets>> {
  let params = new HttpParams()
    .set('page', page)
    .set('size', size);

  for (const [key, value] of Object.entries(filter)) {
    if (value !== undefined && value !== null && value !== '') {
      params = params.set(key, String(value));
    }
  }

  return this.http.get<Page<Billets>>(
    `${this.apiUrl}/billets`,
    { params }
  );
}

  getReport(filter: BilletsFilter = {}, page = 0, size = 10): Observable<BilletsReportResponse> {
    let params = new HttpParams().set('page', page).set('size', size);
    for (const [key, value] of Object.entries(filter)) {
      if (value !== undefined && value !== null && value !== '') {
        params = params.set(key, String(value));
      }
    }
    return this.http.get<BilletsReportResponse>(`${this.apiUrl}/billets/report`, { params });
  }

  getById(id: number): Observable<Billets> {
    return this.http.get<Billets>(`${this.apiUrl}/billets/${id}`);
  }

  getSummary(
    q?: string,
    categoryId?: number
  ): Observable<BilletsSummary> {
    let params = new HttpParams();

    if (q?.trim()) {
      params = params.set('q', q.trim());
    }

    if (categoryId != null) {
      params = params.set('categoryId', categoryId);
    }

    return this.http.get<BilletsSummary>(
      `${this.apiUrl}/billets/summary`,
      { params }
    );
  }

  create(billets: Billets): Observable<Billets> {
    return this.http.post<Billets>(`${this.apiUrl}/billets`, billets);
  }

  update(id: number, billets: Billets): Observable<Billets> {
    return this.http.put<Billets>(`${this.apiUrl}/billets/${id}`, billets);
  }

  delete(id: number): Observable<void> {
    return this.http.delete<void>(`${this.apiUrl}/billets/${id}`);
  }

  findBeneficiary(barcode: string): Observable<{ beneficiary: string } | null> {
    return this.http.get<{ beneficiary: string } | null>(
      `${this.apiUrl}/billets/beneficiary`,
      { params: new HttpParams().set('barcode', barcode) }
    );
  }

  getDueThisWeek(year: number, page = 0, size = 20): Observable<Page<BilletWeek>> {
    const params = new HttpParams().set('year', year).set('page', page).set('size', size);
    return this.http.get<Page<BilletWeek>>(`${this.apiUrl}/billets/due-this-week`, { params });
  }

  pay(id: number): Observable<Billets> {
    return this.http.post<Billets>(`${this.apiUrl}/billets/${id}/pay`, {});
  }

  findSupplierCategory(name: string) {
    return this.http.get<{ categoryId: number | null } | null>(
      `${this.apiUrl}/beneficiary-category`, { params: { name } });
  }
}
