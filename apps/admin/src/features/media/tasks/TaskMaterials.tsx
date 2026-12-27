import { FolderPlus } from "lucide-react";
import { useState } from "react";
import { IconButton } from "@/components/kit";
import { AssetPicker } from "../library/AssetPicker";
import { tasksApi } from "./api";
import { AssetThumbs } from "./AssetThumbs";
import { TaskSection } from "./TaskSection";
import type { TaskDetail } from "./types";
import type { TaskChanges } from "./use-task-changes";

export function TaskMaterials({ task, changes }: { task: TaskDetail; changes: TaskChanges }) {
  const [picking, setPicking] = useState(false);
  const { canAct } = task.permissions;
  return (
    <TaskSection
      title="Materiais do acervo"
      action={canAct && <IconButton icon={FolderPlus} label="Anexar do acervo" onClick={() => setPicking(true)} />}
    >
      {task.assets.length > 0 ? (
        <AssetThumbs
          assets={task.assets}
          onRemove={canAct ? (asset) => void changes.write(async () => ({ assets: await tasksApi.removeAsset(task.id, asset.id) })) : undefined}
        />
      ) : (
        <p className="text-sm text-muted-foreground">Nenhum material anexado.</p>
      )}
      <AssetPicker
        open={picking}
        onClose={() => setPicking(false)}
        multiple
        onPick={(assets) => {
          if (assets.length === 0) return;
          void changes.write(async () => ({ assets: await tasksApi.addAssets(task.id, assets.map((a) => a.id)) }));
        }}
      />
    </TaskSection>
  );
}
