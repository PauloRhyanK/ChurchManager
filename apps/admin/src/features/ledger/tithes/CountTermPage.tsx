import { formatCents, formatDate } from "@/lib/format";
import { PAYMENT_METHOD_LABELS } from "../shared";
import type { CashCount } from "./tithes-api";

/** Termo de contagem para assinar: dois conferentes, totais por forma e por categoria. */
export function CountTermPage({ c }: { c: CashCount }) {
  const diff = c.differenceCents ?? 0;
  return (
    <article className="space-y-4 bg-white p-6 text-sm text-black shadow print:p-0 print:shadow-none">
      <header className="border-b pb-3 text-center">
        <h1 className="text-lg font-bold">Termo de contagem de culto</h1>
        <p className="text-gray-700">{c.title} · {formatDate(c.occurredAt, "datetime")}</p>
        <p className="text-xs text-gray-600">{[c.worshipServiceName, c.branchName, `Caixa: ${c.accountName}`].filter(Boolean).join(" · ")}</p>
      </header>
      <section className="grid grid-cols-2 gap-4 text-xs">
        <div><div className="font-semibold">Total por forma</div>{c.byMethod.map((m) => (
          <div key={m.paymentMethod} className="flex justify-between"><span>{PAYMENT_METHOD_LABELS[m.paymentMethod]}</span><span className="tabular-nums">{formatCents(m.totalCents)}</span></div>
        ))}</div>
        <div><div className="font-semibold">Total por categoria</div>{c.byCategory.map((m) => (
          <div key={m.categoryId} className="flex justify-between"><span>{m.categoryName}</span><span className="tabular-nums">{formatCents(m.totalCents)}</span></div>
        ))}</div>
      </section>
      <table className="w-full border-collapse text-xs">
        <thead><tr className="border-b text-left"><th className="py-1">Categoria</th><th>Forma</th><th>Contribuinte</th><th>Envelope</th><th className="text-right">Valor</th></tr></thead>
        <tbody>
          {c.lines.map((l) => (
            <tr key={l.id} className="border-b border-gray-200">
              <td className="py-1">{l.categoryName}</td><td>{PAYMENT_METHOD_LABELS[l.paymentMethod]}</td>
              <td>{l.memberName ?? "—"}</td><td>{l.envelopeNumber ?? "—"}</td>
              <td className="text-right tabular-nums">{formatCents(l.amountCents)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <section className="space-y-0.5">
        <div className="flex justify-between"><span>Total contado</span><strong className="tabular-nums">{formatCents(c.countedTotalCents)}</strong></div>
        <div className="flex justify-between"><span>Total conferido</span><strong className="tabular-nums">{c.conferredTotalCents == null ? "—" : formatCents(c.conferredTotalCents)}</strong></div>
        {diff !== 0 && <div className="flex justify-between text-red-700"><span>Diferença</span><span className="tabular-nums">{formatCents(diff)}</span></div>}
        {c.differenceReason && <p className="text-xs">Justificativa: {c.differenceReason}</p>}
      </section>
      <section className="grid grid-cols-2 gap-10 pt-12 text-center text-xs">
        <div className="border-t border-gray-500 pt-1">{c.counterOneName ?? "Primeiro contador"}<div className="text-gray-600">Contagem</div></div>
        <div className="border-t border-gray-500 pt-1">{c.counterTwoName ?? "Segundo contador"}<div className="text-gray-600">Conferência</div></div>
      </section>
    </article>
  );
}
