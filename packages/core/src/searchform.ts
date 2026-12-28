// Search-form discovery for KL ERP data routes.
//
// Many KL ERP "data" routes (Attendance Register, Timetable, My CGPA, Exam
// Seating) render an empty Yii search form — a set of <select> dropdowns for
// Academicyear / Semesterid plus a hidden _csrf input — when the request
// carries no valid filters, instead of the data table. To get real data the
// form must be *submitted*, not just fetched.
//
// This helper is DOM-agnostic: it accepts any `Document` (browser DOMParser
// result, extension page, or JSDOM instance in the Node relay) and returns
// the form's resolved action URL + all its field values, with the requested
// academic year / semester pre-selected on matching <select> options.

export interface DiscoveredForm {
  /** Fully-resolved form action URL. */
  action: string;
  /** Uppercased form method ('GET' | 'POST' | ...). */
  method: string;
  /**
   * Submit-ready field values: every non-disabled named control in the form
   * (hidden inputs incl. _csrf, text inputs, and selects — where options are
   * matched to the requested year/semester when possible).
   */
  fields: Record<string, string>;
}

export function discoverSearchForm(
  doc: Document,
  baseUrl: string,
  filters?: { academicYear?: string; semester?: string }
): DiscoveredForm | null {
  const forms = Array.from(doc.querySelectorAll('form'));
  if (forms.length === 0) return null;

  // Prefer a form that carries a year/semester filter <select>; otherwise the
  // first form on the page.
  const hasFilterSelect = (f: HTMLFormElement): boolean =>
    Array.from(f.querySelectorAll('select')).some((s) => {
      const ident = `${s.name || ''} ${s.id || ''}`.toLowerCase();
      return /academicyear|semester|year|semid|^sem$/.test(ident);
    });
  const form = forms.find(hasFilterSelect) ?? forms[0];

  let action = form.getAttribute('action') || '';
  try {
    action = new URL(action || '.', baseUrl).href;
  } catch {
    action = baseUrl;
  }
  const method = (form.getAttribute('method') || 'get').toUpperCase();

  const fields: Record<string, string> = {};
  const set = (name: string, value: string): void => {
    if (name && !(name in fields)) fields[name] = value;
  };

  for (const el of Array.from(form.elements)) {
    const tag = el.tagName.toUpperCase();
    const name = el.getAttribute('name') || '';
    if (el.hasAttribute('disabled')) continue;

    if (tag === 'SELECT') {
      const sel = el as HTMLSelectElement;
      let value = sel.value;
      const low = name.toLowerCase();
      const pickMatch = (match: string | undefined): void => {
        if (!match) return;
        const opt = Array.from(sel.options).find(
          (o) => o.value === match || o.text === match
        );
        if (opt) value = opt.value;
      };
      if (filters?.academicYear && /academicyear|year/i.test(low)) {
        pickMatch(filters.academicYear);
      }
      if (filters?.semester && /semester|sem/i.test(low)) {
        pickMatch(filters.semester);
      }
      set(name, value);
    } else if (tag === 'TEXTAREA') {
      set(name, (el as HTMLTextAreaElement).value);
    } else if (tag === 'INPUT') {
      const input = el as HTMLInputElement;
      const type = (input.type || 'text').toLowerCase();
      if (['submit', 'button', 'image', 'reset'].includes(type)) continue;
      if (type === 'checkbox' || type === 'radio') {
        if (input.checked) set(name, input.value || 'on');
      } else {
        set(name, input.value);
      }
    }
  }

  return { action, method, fields };
}

/**
 * Page inspection heuristics shared by the Node relay and the extension, so
 * both use the exact same "is this a filter form or a data page?" logic.
 */

/** True when the HTML carries at least one table with real rows/cells. */
export function hasDataTable(html: string): boolean {
  if (!/<table[\s>]/i.test(html)) return false;
  return /<t[rd][\s>]/i.test(html) || /<tr[\s>]/i.test(html);
}

/** True when the HTML contains a form with at least one <select> (a Yii search form). */
export function hasFilterForm(html: string): boolean {
  return /<form[\s>]/i.test(html) && /<select[\s>]/i.test(html);
}

/**
 * A route that should have data returned only a year/semester filter form
 * instead of a data table must be *submitted* to get real rows.
 */
export function needsFormSubmit(html: string): boolean {
  return hasFilterForm(html) && !hasDataTable(html);
}
