import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Info, Save } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { EmptyState } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { SelectField } from "@/features/members/shared/SelectField";
import { getApiErrorMessage } from "@/lib/api";
import { cellsApi } from "../shared/cells-api";
import { cellKeys } from "../shared/types";

/** Para onde vai a oferta lançada na frequência: conta, categoria e centro de custo do Financeiro. */
export function OfferingTab({ canEdit }: { canEdit: boolean }) {
  const qc = useQueryClient();
  const cur = useQuery({ queryKey: cellKeys.settings, queryFn: cellsApi.settings });
  const opts = useQuery({ queryKey: [...cellKeys.settings, "options"], queryFn: cellsApi.settingsOptions });
  const [account, setAccount] = useState("");
  const [category, setCategory] = useState("");
  const [costCenter, setCostCenter] = useState("");
  useEffect(() => {
    if (!cur.data) return;
    setAccount(cur.data.offeringAccountId ?? "");
    setCategory(cur.data.offeringCategoryId ?? "");
    setCostCenter(cur.data.offeringCostCenterId ?? "");
  }, [cur.data]);
  const save = useMutation({
    mutationFn: () =>
      cellsApi.putSettings({ offeringAccountId: account || null, offeringCategoryId: category || null, offeringCostCenterId: costCenter || null }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: cellKeys.settings });
      toast.success("Configuração salva.");
    },
    onError: (e) => toast.error(getApiErrorMessage(e)),
  });
  if (cur.isLoading || opts.isLoading) return <Skeleton className="h-48 w-full" />;
  if (!opts.data) return <EmptyState title="Não foi possível carregar o Financeiro" description={getApiErrorMessage(opts.error)} icon={Info} compact />;
  const o = opts.data;
  const defaultCat = o.categories.find((c) => c.id === o.defaultCategoryId);
  return (
    <div className="max-w-xl space-y-4">
      <p className="text-sm text-muted-foreground">
        Ao lançar uma frequência com oferta, o valor entra no <Link className="underline underline-offset-4" to="/financeiro/lancamentos">Financeiro</Link> como entrada
        paga, na data da reunião. Se a oferta for corrigida ou a reunião excluída, o lançamento é cancelado ou refeito.
      </p>
      <div className="space-y-1.5">
        <Label htmlFor="off-account">Conta que recebe a oferta</Label>
        <SelectField id="off-account" value={account} onChange={setAccount} options={o.accounts.map((a) => ({ value: a.id, label: a.name }))} emptyLabel="Não lançar no Financeiro" placeholder="Escolher a conta" disabled={!canEdit} />
        {!account && <p className="text-xs text-amber-700">Sem conta, a oferta fica só na frequência e não vai ao Financeiro.</p>}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="off-cat">Categoria</Label>
        <SelectField
          id="off-cat"
          value={category}
          onChange={setCategory}
          options={o.categories.map((c) => ({ value: c.id, label: c.name }))}
          emptyLabel={defaultCat ? `Padrão: ${defaultCat.name}` : "Padrão das ofertas"}
          placeholder="Escolher"
          disabled={!canEdit}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="off-cc">Centro de custo (opcional)</Label>
        <SelectField id="off-cc" value={costCenter} onChange={setCostCenter} options={o.costCenters.map((c) => ({ value: c.id, label: c.name }))} emptyLabel="Nenhum" placeholder="Escolher" disabled={!canEdit} />
      </div>
      {canEdit && (
        <Button className="gap-2" onClick={() => save.mutate()} disabled={save.isPending}>
          <Save className="h-4 w-4" aria-hidden="true" /> Salvar
        </Button>
      )}
    </div>
  );
}
