import { formatCents, formatDate } from "@/lib/format";
import { PAYMENT_METHOD_LABELS, type LedgerPaymentMethod } from "../shared";
import type { Statement } from "./tithes-api";

/** Uma página do informe anual de contribuições de um membro. */
export function StatementPage({ s }: { s: Statement }) {
  return (
    <article className="space-y-4 bg-white p-6 text-sm text-black shadow print:p-0 print:shadow-none">
      <header className="border-b pb-3 text-center">
        <h1 className="text-lg font-bold">{s.church.name}</h1>
        <p className="text-xs text-gray-600">
          {[s.church.document && `CNPJ/CPF ${s.church.document}`, s.church.address, s.church.phone, s.church.email].filter(Boolean).join(" · ")}
        </p>
        <h2 className="mt-3 text-base font-semibold">Informe de contribuições — {s.year}</h2>
      </header>
      <p>
        Declaramos que <strong>{s.member.name}</strong>
        {s.member.cpfMasked ? ` (CPF ${s.member.cpfMasked})` : ""} contribuiu com <strong>{formatCents(s.totalCents)}</strong> a esta igreja entre 01/01/{s.year} e 31/12/{s.year}, conforme os lançamentos abaixo.
      </p>
      {s.entries.length === 0 ? (
        <p className="text-gray-600">Sem contribuições identificadas no ano.</p>
      ) : (
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr className="border-b text-left">
              <th className="py-1">Data</th>
              <th>Categoria</th>
              <th>Forma</th>
              <th className="text-right">Valor</th>
            </tr>
          </thead>
          <tbody>
            {s.entries.map((e) => (
              <tr key={e.id} className="border-b border-gray-200">
                <td className="py-1">{formatDate(e.date)}</td>
                <td>{e.categoryName}</td>
                <td>{e.paymentMethod ? PAYMENT_METHOD_LABELS[e.paymentMethod as LedgerPaymentMethod] : "—"}</td>
                <td className="text-right tabular-nums">{formatCents(e.amountCents)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="space-y-0.5 text-xs">
        {s.byCategory.map((c) => (
          <div key={c.categoryName} className="flex justify-between"><span>{c.categoryName}</span><span className="tabular-nums">{formatCents(c.totalCents)}</span></div>
        ))}
        <div className="flex justify-between border-t pt-1 text-sm font-bold"><span>Total do ano</span><span className="tabular-nums">{formatCents(s.totalCents)}</span></div>
      </div>
      <footer className="pt-10 text-center text-xs text-gray-600">
        <div className="mx-auto w-64 border-t border-gray-500 pt-1">Tesouraria — {s.church.name}</div>
        <p className="mt-2">Emitido em {formatDate(s.issuedAt)}.</p>
      </footer>
    </article>
  );
}
