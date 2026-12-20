import type { CSSProperties } from "react";
import { formatDate } from "@/lib/format";
import type { CardItem } from "../reports/reports-api";

/** Tamanho CR80 (85,6 × 54 mm). Estilos inline: o mesmo componente vai para a tela e para a janela de impressão. */
const card: CSSProperties = {
  width: "85.6mm", height: "54mm", boxSizing: "border-box", border: "0.3mm solid #cbd5e1", borderRadius: "3mm",
  overflow: "hidden", display: "flex", flexDirection: "column", background: "#fff", color: "#0f172a",
  fontFamily: "system-ui, -apple-system, Segoe UI, sans-serif", pageBreakInside: "avoid", breakInside: "avoid",
};

export function CardView({
  member, church, logo, validUntil, qr,
}: {
  member: CardItem;
  church: string;
  logo: string | null;
  validUntil: string;
  qr: string | undefined;
}) {
  const initials = member.name.split(" ").filter(Boolean).slice(0, 2).map((p) => p[0]).join("").toUpperCase();
  return (
    <div style={card}>
      <div style={{ background: "#1e3a8a", color: "#fff", display: "flex", alignItems: "center", gap: "2mm", padding: "1.6mm 3mm", height: "9mm", boxSizing: "border-box" }}>
        {logo && <img src={logo} alt="" style={{ height: "6.5mm", width: "6.5mm", objectFit: "contain", background: "#fff", borderRadius: "1mm" }} />}
        <div style={{ fontSize: "9pt", fontWeight: 700, lineHeight: 1.1, flex: 1, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{church}</div>
        <div style={{ fontSize: "6.5pt", letterSpacing: "0.2mm", textTransform: "uppercase" }}>Carteira de membro</div>
      </div>
      <div style={{ display: "flex", flex: 1, gap: "3mm", padding: "3mm", minHeight: 0 }}>
        <div style={{ width: "20mm", height: "26mm", borderRadius: "1.5mm", background: "#e2e8f0", overflow: "hidden", flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", fontSize: "14pt", color: "#475569" }}>
          {member.photoUrl ? <img src={member.photoUrl} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : initials}
        </div>
        <div style={{ flex: 1, minWidth: 0, fontSize: "7.5pt", lineHeight: 1.35 }}>
          <div style={{ fontSize: "10pt", fontWeight: 700, lineHeight: 1.15, marginBottom: "1mm" }}>{member.name}</div>
          <div><b>Matrícula:</b> {member.registrationNumber ?? "—"}</div>
          {member.title && <div><b>Cargo:</b> {member.title}</div>}
          <div><b>Membro desde:</b> {member.membershipDate ? formatDate(member.membershipDate) : "—"}</div>
          <div><b>Validade:</b> {validUntil ? formatDate(validUntil) : "—"}</div>
        </div>
        {qr && <img src={qr} alt="QR Code da ficha" style={{ width: "17mm", height: "17mm", alignSelf: "flex-end", flexShrink: 0 }} />}
      </div>
    </div>
  );
}
