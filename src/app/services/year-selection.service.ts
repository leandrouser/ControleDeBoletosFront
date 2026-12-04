import { Injectable, signal } from '@angular/core';

const CURRENT_YEAR = new Date().getFullYear();
const YEAR_OPTIONS = Array.from({ length: 6 }, (_, index) => CURRENT_YEAR + index);

@Injectable({ providedIn: 'root' })
export class YearSelectionService {
  readonly years = YEAR_OPTIONS;
  readonly year = signal(this.readSavedYear());

  setYear(year: number): void {
    if (!Number.isInteger(year)) return;
    this.year.set(year);
    try { localStorage.setItem('billets-selected-year', String(year)); } catch { /* storage can be unavailable */ }
  }

  private readSavedYear(): number {
    try {
      const saved = Number(localStorage.getItem('billets-selected-year'));
      if (YEAR_OPTIONS.includes(saved)) return saved;
    } catch { /* storage can be unavailable */ }
    return CURRENT_YEAR;
  }
}
