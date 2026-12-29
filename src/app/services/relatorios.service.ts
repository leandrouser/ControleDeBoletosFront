import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { BilletsReportResponse, BilletsService } from './billets.service';

type ReportStatus = 'Pendente' | 'Vencido' | 'Pago' | 'Cancelado';
export type ReportStatusFilter = 'TODOS' | 'PENDING' | 'PAID' | 'CANCELED';
export type ReportPeriod = 'dia' | 'semana' | 'mes';

export interface ReportDateFilter {
  dueFrom?: string;
  dueTo?: string;
  paymentFrom?: string;
  paymentTo?: string;
  categoryId?: number;
  status?: ReportStatusFilter;
}

export interface Relatorio {
  totalBillets: number;
  valorTotal: number;
  totaisPorPeriodo: Record<ReportPeriod, number>;
  billetsPorCategoria: { categoria: string; quantidade: number; valor: number }[];
  billetsPorStatus: { status: ReportStatus; quantidade: number; valor: number }[];
  billets: {
    id?: number;
    beneficiario: string;
    vencimento: string;
    categoria: string;
    status: ReportStatus;
    valor: number;
  }[];
  billetsTotalElements: number;
  billetsTotalPages: number;
}

@Injectable({ providedIn: 'root' })
export class RelatoriosService {
  private readonly billetsService = inject(BilletsService);

  getRelatorio(filters: ReportDateFilter = {}, page = 0, size = 10): Observable<Relatorio> {
    const { status, ...dateAndCategoryFilters } = filters;
    return this.billetsService.getReport({
      ...dateAndCategoryFilters,
      status: status === 'TODOS' ? undefined : status
    }, page, size).pipe(map((response) => this.toRelatorio(response)));
  }

  private toRelatorio(response: BilletsReportResponse): Relatorio {
    return {
      totalBillets: response.totalBillets,
      valorTotal: response.valorTotal,
      totaisPorPeriodo: response.totaisPorPeriodo,
      billetsPorCategoria: response.billetsPorCategoria,
      billetsPorStatus: response.billetsPorStatus as Relatorio['billetsPorStatus'],
      billets: response.billets.content as Relatorio['billets'],
      billetsTotalElements: response.billets.totalElements,
      billetsTotalPages: response.billets.totalPages
    };
  }
}
