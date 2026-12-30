import React, { useId, useMemo, useState } from 'react';
import { Search, ChevronDown, X } from 'lucide-react';

export interface SearchableProduct {
  id: string;
  name: string;
  cashPrice: number;
  installmentFrom: number;
}

const normalize = (value: string) => value.toLocaleLowerCase().normalize('NFKC')
  .replace(/[\u064b-\u065f\u0670\u0640]/g, '')
  .replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
  .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660))
  .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0))
  .replace(/\s+/g, ' ').trim();

export function ProductSearchSelect({ products, value, onChange }: {
  products: SearchableProduct[];
  value: string;
  onChange: (id: string) => void;
}) {
  const listId = useId();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const selected = products.find((p) => p.id === value);
  const results = useMemo(() => {
    const terms = normalize(query).split(' ').filter(Boolean);
    return products.filter((p) => terms.every((term) => normalize(p.name).includes(term)));
  }, [products, query]);
  const choose = (id: string) => {
    onChange(id);
    setQuery('');
    setOpen(false);
    setActive(0);
  };
  return (
    <div className="relative" dir="rtl">
      <div className="flex items-center gap-2 bg-slate-950 border border-slate-800 rounded-xl px-3 focus-within:border-emerald-500">
        <Search className="w-4 h-4 shrink-0 text-emerald-400" aria-hidden="true" />
        <input
          type="text"
          role="combobox"
          aria-label="ابحث عن منتج من قاعدة بيانات المعرض"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={listId}
          aria-activedescendant={open && results.length ? `${listId}-item-${active}` : undefined}
          placeholder={selected ? selected.name : 'ابحث عن منتج بالاسم أو المواصفات...'}
          value={query}
          onFocus={() => { setOpen(true); setActive(0); }}
          onChange={(e) => { setQuery(e.target.value); setOpen(true); setActive(0); }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') { setOpen(false); setQuery(''); }
            if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setActive((n) => Math.min(n + 1, results.length - 1)); }
            if (e.key === 'ArrowUp') { e.preventDefault(); setOpen(true); setActive((n) => Math.max(0, n - 1)); }
            if (e.key === 'Enter' && open && results[active]) { e.preventDefault(); choose(results[active].id); }
          }}
          onBlur={() => window.setTimeout(() => setOpen(false), 120)}
          className="min-w-0 flex-1 bg-transparent py-2.5 text-xs text-white outline-none placeholder:text-slate-500"
        />
        {value && <button type="button" aria-label="إلغاء اختيار المنتج" onClick={() => choose('')} className="text-slate-400 hover:text-white"><X className="w-4 h-4" /></button>}
        <button type="button" aria-label="عرض قائمة المنتجات" aria-expanded={open} onClick={() => { setOpen(!open); setActive(0); }} className="text-slate-400 hover:text-white"><ChevronDown className="w-4 h-4" /></button>
      </div>
      {open && (
        <div id={listId} role="listbox" aria-label="نتائج البحث عن المنتجات" className="absolute z-50 mt-1 max-h-64 w-full overflow-y-auto rounded-xl border border-slate-700 bg-slate-950 shadow-xl">
          <button type="button" role="option" aria-selected={!value} onMouseDown={(e) => e.preventDefault()} onClick={() => choose('')} className="block w-full px-3 py-2 text-right text-xs text-slate-300 hover:bg-slate-800">بدون منتج (محتوى عام للمعرض)</button>
          {results.length ? results.map((p, i) => (
            <button key={p.id} id={`${listId}-item-${i}`} type="button" role="option" aria-selected={p.id === value} onMouseDown={(e) => e.preventDefault()} onMouseEnter={() => setActive(i)} onClick={() => choose(p.id)} className={`block w-full px-3 py-2 text-right text-xs ${active === i ? 'bg-emerald-900/50 text-white' : 'text-slate-200 hover:bg-slate-800'}`}>
              <span className="block font-semibold">{p.name}</span>
              <span className="block text-[10px] text-emerald-400">القسط من {p.installmentFrom.toLocaleString()} د.ع | كاش {p.cashPrice.toLocaleString()} د.ع</span>
            </button>
          )) : <p className="px-3 py-3 text-xs text-slate-400">لا توجد منتجات مطابقة</p>}
        </div>
      )}
    </div>
  );
}
