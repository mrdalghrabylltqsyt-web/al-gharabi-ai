import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Loader2, Plus, RefreshCw, Wallet } from 'lucide-react';
import { apiService } from '../../services/api';

/**
 * مصروفات التسويق + بند الربح (للمالك): المصروف يُحفظ قبل الرد، والتكلفة تُنسب
 * لحملة بإقرار المالك فقط، والإلغاء قيد عكسي موثّق بلا حذف.
 */
function monthOptions(n = 6): string[] {
  const out: string[] = [];
  const d = new Date();
  for (let i = 0; i < n; i += 1) {
    const x = new Date(d.getFullYear(), d.getMonth() - i, 1);
    out.push(`${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}`);
  }
  return out;
}

export function ProfitLedgerPanel() {
  const months = monthOptions();
  const [month, setMonth] = useState(months[0]);
  const [list, setList] = useState<any>(null);
  const [statement, setStatement] = useState<any>(null);
  const [campaigns, setCampaigns] = useState<Array<{ id: string; name: string }>>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [noteText, setNoteText] = useState('');
  const [campaignId, setCampaignId] = useState('');
  const [voidingId, setVoidingId] = useState<string | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [returns, setReturns] = useState<any>(null);
  const [returnVoidId, setReturnVoidId] = useState<string | null>(null);
  const [returnVoidReason, setReturnVoidReason] = useState('');
  const [legacyAudit, setLegacyAudit] = useState<any>(null);
  const [auditBusy, setAuditBusy] = useState(false);

  const load = useCallback(async () => {
    setBusy(true); setError(null);
    try {
      const [expenses, stmt, returnsList] = await Promise.all([
        apiService.listProfitExpenses(month),
        apiService.getProfitStatement(month),
        apiService.listProfitReturns(month),
      ]);
      setList(expenses);
      setStatement(stmt?.statement || null);
      setReturns(returnsList);
    } catch (e: any) {
      setError(e?.message || 'تعذر تحميل المصروفات والربح');
    } finally {
      setBusy(false);
    }
  }, [month]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    let alive = true;
    apiService.listMarketingCampaigns(50)
      .then((rows) => { if (alive) setCampaigns((rows || []).map((r) => ({ id: r.id, name: r.name }))); })
      .catch(() => undefined);
    return () => { alive = false; };
  }, []);

  const submit = async () => {
    const value = Number(amount);
    if (!Number.isSafeInteger(value) || value <= 0) { setError('المبلغ بالدينار العراقي الصحيح فقط (بلا كسور).'); return; }
    if (!noteText.trim()) { setError('بيان المصروف مطلوب.'); return; }
    setBusy(true); setError(null); setNote(null);
    try {
      const res = await apiService.recordProfitExpense({
        month, amount: value, note: noteText.trim(), campaignId: campaignId || null,
        requestId: `${month}-${value}-${Date.now()}`,
      });
      const attribution = res?.attribution?.campaignAttribution;
      setNote(`حُفظ المصروف: ${value.toLocaleString('ar-IQ')} د.ع • ${attribution === 'owner_asserted' ? 'منسوب للحملة بإقرارك' : 'غير منسوب'}`);
      setAmount(''); setNoteText(''); setCampaignId('');
      await load();
    } catch (e: any) {
      setError(e?.message || 'تعذر تسجيل المصروف');
    } finally {
      setBusy(false);
    }
  };

  const submitVoid = async (id: string) => {
    const reason = voidReason.trim();
    if (reason.length < 3) { setError('سبب الإلغاء مطلوب (3 أحرف على الأقل).'); return; }
    setBusy(true); setError(null);
    try {
      await apiService.voidProfitExpense(id, reason);
      setVoidingId(null); setVoidReason('');
      setNote('أُلغي المصروف بقيد عكسي موثّق — لم يُحذف، واستُبعد من حساب الشهر.');
      await load();
    } catch (e: any) {
      setError(e?.message || 'تعذر إلغاء المصروف');
    } finally {
      setBusy(false);
    }
  };

  const submitReturnVoid = async (id: string) => {
    const reason = returnVoidReason.trim();
    if (reason.length < 3) { setError('سبب إلغاء المرتجع مطلوب (3 أحرف على الأقل).'); return; }
    setBusy(true); setError(null);
    try {
      await apiService.voidProfitReturn(id, reason);
      setReturnVoidId(null); setReturnVoidReason('');
      setNote('أُلغي المرتجع بقيد عكسي موثّق — لم يُحذف، واستُبعد من خصم الإيراد وسقف البيع.');
      await load();
    } catch (e: any) {
      setError(e?.message || 'تعذر إلغاء المرتجع');
    } finally {
      setBusy(false);
    }
  };

  const runLegacyAudit = async () => {
    setAuditBusy(true); setError(null);
    try {
      setLegacyAudit(await apiService.auditLegacyProfitExclusions());
    } catch (e: any) {
      setError(e?.message || 'تعذر جرد السجلات المستبعدة');
    } finally {
      setAuditBusy(false);
    }
  };

  const rows: any[] = Array.isArray(list?.expenses) ? list.expenses : [];
  const totals = statement?.totals || null;
  const missing: any[] = Array.isArray(statement?.missingInputs) ? statement.missingInputs : [];
  const limits = statement?.limits || null;
  const campaignName = (id: string | null | undefined) => (id ? campaigns.find((c) => c.id === id)?.name || id : '—');
  const fmt = (n: unknown) => Number(n || 0).toLocaleString('ar-IQ');
  const reached = Boolean(limits?.expenses?.reached);
  const returnRows: any[] = Array.isArray(returns?.returns) ? returns.returns : [];

  return (
    <section className="glass rounded-2xl p-5 space-y-3" dir="rtl" aria-label="مصروفات التسويق والربح">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h3 className="font-semibold text-slate-100 flex items-center gap-2"><Wallet className="w-4 h-4 text-amber-300" /> مصروفات التسويق والربح</h3>
        <div className="flex items-center gap-2">
          <select value={month} onChange={(e) => setMonth(e.target.value)} className="bg-slate-950 border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-white" aria-label="الشهر">
            {months.map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
          <button type="button" onClick={() => void load()} disabled={busy} className="px-2.5 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-xs text-white flex items-center gap-1">
            <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} /> تحديث
          </button>
        </div>
      </div>

      {error && <p className="text-xs text-rose-300">{error}</p>}
      {note && <p className="text-xs text-emerald-300">{note}</p>}

      <div className="flex flex-wrap gap-2 items-center">
        <input
          type="number" inputMode="numeric" min={1} step={1} value={amount}
          onChange={(e) => setAmount(e.target.value)}
          placeholder="مبلغ المصروف (د.ع)"
          className="w-40 text-xs rounded-xl bg-slate-950 border border-slate-700 text-slate-100 p-2"
        />
        <input
          type="text" value={noteText} onChange={(e) => setNoteText(e.target.value)}
          placeholder="البيان (مثال: إعلان فيسبوك)"
          className="w-56 text-xs rounded-xl bg-slate-950 border border-slate-700 text-slate-100 p-2"
        />
        <select
          value={campaignId} onChange={(e) => setCampaignId(e.target.value)} aria-label="الحملة (اختياري)"
          className="w-52 text-xs rounded-xl bg-slate-950 border border-slate-700 text-slate-100 p-2"
        >
          <option value="">بدون حملة (غير منسوب)</option>
          {campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <button
          type="button" disabled={busy || !amount || !noteText.trim()} onClick={() => void submit()}
          className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold disabled:opacity-50 flex items-center gap-1"
        >
          {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />} تسجيل مصروف
        </button>
      </div>

      <div className="rounded-xl bg-slate-950/60 border border-slate-800 p-3">
        <p className="text-[11px] font-bold text-slate-200">
          الربح: {statement?.status === 'verified' ? `صافي ${fmt(totals?.netProfit)} د.ع` : 'غير متاح (مدخلات ناقصة)'}
        </p>
        <p className="text-[10px] text-slate-500">
          مسجّل: {fmt(totals?.expenses)} د.ع • مصروف ملغى: {fmt(totals?.voidedExpenses)} • مرتجع ملغى: {fmt(totals?.voidedReturns)} • ناقص: {missing.length} • {statement?.note || 'لا ربح بلا بيانات'}
        </p>
        {reached && (
          <p className="text-[10px] text-amber-300 flex items-center gap-1 mt-1">
            <AlertTriangle className="w-3 h-3" /> بلغت سقف المصروفات ({fmt(limits?.expenses?.stored)}/{fmt(limits?.expenses?.max)}) — يُسقَط الأقدم عند الكتابة.
          </p>
        )}
      </div>

      {rows.length === 0 ? (
        <p className="text-xs text-slate-500 text-center py-3">{busy ? 'جارٍ التحميل…' : 'لا مصروفات مسجّلة لهذا الشهر — غيابها لا يعني صفر إنفاق.'}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead><tr className="text-slate-400"><th className="text-right p-2">المبلغ</th><th className="text-right p-2">البيان</th><th className="p-2">الحملة</th><th className="p-2">الحالة</th><th className="p-2">إجراء</th></tr></thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className="border-t border-slate-800 text-slate-200">
                  <td className="p-2">{fmt(row.amount)}</td>
                  <td className="p-2">{row.note}</td>
                  <td className="p-2 text-center text-slate-400">{campaignName(row.campaignId)}</td>
                  <td className="p-2 text-center">{row.voidedAt ? <span className="text-rose-300">ملغى: {row.voidReason}</span> : <span className="text-emerald-300">مسجّل</span>}</td>
                  <td className="p-2 text-center">
                    {row.voidedAt ? '—' : voidingId === row.id ? (
                      <span className="flex items-center gap-1 justify-center">
                        <input value={voidReason} onChange={(e) => setVoidReason(e.target.value)} placeholder="سبب الإلغاء" className="w-28 text-[10px] rounded-lg bg-slate-950 border border-slate-700 text-slate-100 p-1" />
                        <button type="button" onClick={() => void submitVoid(row.id)} className="text-[10px] text-rose-300">تأكيد</button>
                        <button type="button" onClick={() => { setVoidingId(null); setVoidReason(''); }} className="text-[10px] text-slate-400">إلغاء</button>
                      </span>
                    ) : (
                      <button type="button" onClick={() => setVoidingId(row.id)} className="text-[10px] text-rose-300">إلغاء بقيد عكسي</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="rounded-xl bg-slate-950/60 border border-slate-800 p-3 space-y-2">
        <p className="text-[11px] font-bold text-slate-200">
          مرتجعات الشهر: {fmt(returns?.count)} سجل • فعّال {fmt(returns?.totals?.activeAmount)} د.ع • ملغى {fmt(returns?.totals?.voidedCount)}
        </p>
        {returnRows.length === 0 ? (
          <p className="text-[10px] text-slate-500">لا مرتجعات مسجّلة لهذا الشهر — غيابها لا يعني صفر إرجاع.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead><tr className="text-slate-400"><th className="text-right p-2">المبلغ</th><th className="text-right p-2">البيعة</th><th className="text-right p-2">السبب</th><th className="p-2">الحالة</th><th className="p-2">إجراء</th></tr></thead>
              <tbody>
                {returnRows.map((row) => (
                  <tr key={row.id} className="border-t border-slate-800 text-slate-200">
                    <td className="p-2">{fmt(row.amount)}</td>
                    <td className="p-2 text-slate-400">{row.saleId}</td>
                    <td className="p-2">{row.reason || '—'}</td>
                    <td className="p-2 text-center">{row.voidedAt ? <span className="text-rose-300">ملغى: {row.voidReason}</span> : <span className="text-emerald-300">فعّال</span>}</td>
                    <td className="p-2 text-center">
                      {row.voidedAt ? '—' : returnVoidId === row.id ? (
                        <span className="flex items-center gap-1 justify-center">
                          <input value={returnVoidReason} onChange={(e) => setReturnVoidReason(e.target.value)} placeholder="سبب الإلغاء" className="w-28 text-[10px] rounded-lg bg-slate-950 border border-slate-700 text-slate-100 p-1" />
                          <button type="button" onClick={() => void submitReturnVoid(row.id)} className="text-[10px] text-rose-300">تأكيد</button>
                          <button type="button" onClick={() => { setReturnVoidId(null); setReturnVoidReason(''); }} className="text-[10px] text-slate-400">إلغاء</button>
                        </span>
                      ) : (
                        <button type="button" onClick={() => setReturnVoidId(row.id)} className="text-[10px] text-rose-300">إلغاء بقيد عكسي</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="text-[10px] text-slate-500">المرتجع الملغى يبقى في السجل، ويُستبعد من خصم الإيراد ومن سقف قيمة البيع — لا حذف.</p>
      </div>

      <div className="rounded-xl bg-slate-950/60 border border-slate-800 p-3 space-y-2">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <p className="text-[11px] font-bold text-slate-200">جرد السجلات المالية المستبعدة (قراءة فقط)</p>
          <button
            type="button" disabled={auditBusy} onClick={() => void runLegacyAudit()}
            className="px-2.5 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-[10px] text-white disabled:opacity-50"
          >
            {auditBusy ? 'جارٍ الفحص…' : 'افحص الآن'}
          </button>
        </div>
        {!legacyAudit ? (
          <p className="text-[10px] text-slate-500">يكشف صفوف المصروفات والمرتجعات التاريخية التي لا تمرّ من التحقق الحالي — يُقرأ ولا يُعدَّل شيء.</p>
        ) : legacyAudit.available === false ? (
          <p className="text-[10px] text-amber-300">{legacyAudit.note}</p>
        ) : (
          <div className="space-y-1">
            <p className="text-[10px] text-slate-300">
              مستبعد عند التحميل: مصروفات {fmt(legacyAudit.totals?.expensesDropped)} من {fmt(legacyAudit.totals?.expensesStored)} •
              مرتجعات {fmt(legacyAudit.totals?.returnsDropped)} من {fmt(legacyAudit.totals?.returnsStored)} •
              مبيعات مُسقَطة {fmt(legacyAudit.totals?.salesDropped)} ومستبعدة من الحساب {fmt(legacyAudit.totals?.salesExcludedFromAccounting)}
            </p>
            {[...(legacyAudit.droppedExpenses || []), ...(legacyAudit.droppedReturns || []), ...(legacyAudit.droppedSales || []), ...(legacyAudit.salesExcludedFromAccounting || [])].slice(0, 8).map((row: any, i: number) => (
              <p key={`${row.id || 'row'}-${i}`} className="text-[10px] text-rose-300">
                {row.id || '(بلا معرّف)'} · {row.month || '—'} · {row.amountText ?? row.storedAmountType} · {row.reasonAr}
              </p>
            ))}
            <p className="text-[10px] text-slate-500">{(legacyAudit.assurance?.notesAr || []).join(' ')}</p>
          </div>
        )}
      </div>

      <p className="text-[10px] text-slate-500">المصروف يُحفظ قبل الرد؛ إن فشل الحفظ لا يُسجَّل شيء. الإلغاء لا يحذف: يبقى الأثر ويُستبعد من الشهر.</p>
    </section>
  );
}
