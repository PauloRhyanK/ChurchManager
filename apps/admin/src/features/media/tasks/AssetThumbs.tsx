import { FileText, X } from "lucide-react";
import { Link } from "react-router-dom";
import { IconButton } from "@/components/kit";
import { KIND_ICONS } from "../library/kind-icons";
import type { MediaAsset } from "../types";

/** Miniaturas que levam ao arquivo no acervo; `onRemove` liga o "Desanexar". */
export function AssetThumbs({ assets, onRemove }: { assets: MediaAsset[]; onRemove?: (asset: MediaAsset) => void }) {
  return (
    <ul className="flex flex-wrap gap-3">
      {assets.map((asset) => {
        const Icon = KIND_ICONS[asset.kind] ?? FileText;
        return (
          <li key={asset.id} className="relative w-28">
            <Link to={`/midia/acervo/${asset.id}`} title={asset.title} className="block space-y-1 text-xs">
              {asset.urls.thumb ? (
                <img src={asset.urls.thumb} alt="" loading="lazy" className="h-24 w-28 rounded-md border object-cover" />
              ) : (
                <span className="flex h-24 w-28 items-center justify-center rounded-md border bg-muted text-muted-foreground">
                  <Icon className="h-8 w-8" aria-hidden="true" />
                </span>
              )}
              <span className="block truncate">{asset.title}</span>
            </Link>
            {onRemove && (
              <IconButton
                icon={X}
                label={`Desanexar ${asset.title}`}
                variant="secondary"
                className="absolute right-1 top-1 h-6 w-6"
                onClick={() => onRemove(asset)}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}
