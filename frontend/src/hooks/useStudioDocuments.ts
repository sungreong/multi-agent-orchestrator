import type { Labels } from "../components/DocumentLabels";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import { apiFetch } from "../api/client";
import {
  createTextPromptAsset,
  deletePromptAsset,
  rebuildAgentRagIndex,
  updatePromptAssetMode,
  usePromptAssetAsSystemPrompt,
} from "../api/endpoints";
import type { AssetUsageMode } from "../components/AgentStudioDetailPanel";
import { getDraftVersion } from "../pages/agentBuilderUtils";
import { useToastStore } from "../stores/toastStore";
import type { Agent } from "../types/domain";

type Options = {
  selected: Agent | null;
  selectedCanManageAssets: boolean;
  assetUsageMode: AssetUsageMode;
  mergeRequiredToolIds: (ids: string[]) => string[];
  setSelectedToolIds: Dispatch<SetStateAction<string[]>>;
  setPrompt: (prompt: string) => void;
  setSelectedVersionId: (id: string) => void;
};

export function useStudioDocuments({
  selected, selectedCanManageAssets, assetUsageMode, mergeRequiredToolIds,
  setSelectedToolIds, setPrompt, setSelectedVersionId,
}: Options) {
  const queryClient = useQueryClient();
  const showToast = useToastStore((state) => state.show);
  const [textAssetTitle, setTextAssetTitle] = useState("업무 지식.md");
  const [textAssetContent, setTextAssetContent] = useState("");
  const [ragStatus, setRagStatus] = useState("");

  useEffect(() => {
    setTextAssetTitle("업무 지식.md");
    setTextAssetContent("");
    setRagStatus("");
  }, [selected?.id]);

  function refreshDocuments() {
    return Promise.all([
      queryClient.invalidateQueries({ queryKey: ["mine-agents"] }),
      queryClient.invalidateQueries({ queryKey: ["tools"] }),
    ]);
  }

  async function uploadAsset(file: File, labels: Labels) {
    if (!selected || !selectedCanManageAssets) return;
    const form = new FormData();
    form.append("file", file);
    form.append("version_tag", labels.version_tag);
    labels.keywords.forEach(term => form.append("keywords", term));
    form.append("usage_mode", assetUsageMode);
    await apiFetch(`/api/agents/${selected.id}/prompt-assets`, { method: "POST", body: form });
    if (assetUsageMode === "rag") {
      setSelectedToolIds((current) => mergeRequiredToolIds(current));
    }
    await refreshDocuments();
    showToast({ kind: "success", title: "문서 업로드됨", message: `${file.name} 문서가 초안에 추가되었습니다.` });
  }

  async function removeAsset(assetId: string) {
    if (!selectedCanManageAssets) return;
    const asset = selected?.versions.flatMap(v => v.prompt_assets).find(a => a.id === assetId);
    await deletePromptAsset(assetId, asset?.checksum);
    await queryClient.invalidateQueries({ queryKey: ["mine-agents"] });
    showToast({ kind: "success", title: "문서 삭제됨" });
  }

  async function addTextAsset(labels: Labels) {
    if (!selected || !selectedCanManageAssets || !textAssetContent.trim()) return;
    const fileType = textAssetTitle.toLowerCase().endsWith(".txt") ? "txt" : "md";
    await createTextPromptAsset(selected.id, {
      title: textAssetTitle,
      labels,
      content: textAssetContent,
      file_type: fileType,
      usage_mode: assetUsageMode,
    });
    if (assetUsageMode === "rag") {
      setSelectedToolIds((current) => mergeRequiredToolIds(current));
    }
    setTextAssetContent("");
    await refreshDocuments();
    showToast({ kind: "success", title: "문서 추가됨", message: `${textAssetTitle} 문서가 저장되었습니다.` });
  }

  async function changeAssetMode(assetId: string, mode: AssetUsageMode) {
    if (!selected || !selectedCanManageAssets) return;
    await updatePromptAssetMode(selected.id, assetId, mode);
    if (mode === "rag") {
      setSelectedToolIds((current) => mergeRequiredToolIds(current));
    }
    await queryClient.invalidateQueries({ queryKey: ["mine-agents"] });
    showToast({ kind: "success", title: "문서 모드 저장됨" });
  }

  async function promoteAsset(assetId: string) {
    if (!selected || !selectedCanManageAssets) return;
    const updated = await usePromptAssetAsSystemPrompt(selected.id, assetId);
    const version = getDraftVersion(updated) ?? updated.versions[0];
    setPrompt(version.system_prompt);
    setSelectedVersionId(version.id);
    await queryClient.invalidateQueries({ queryKey: ["mine-agents"] });
    showToast({ kind: "success", title: "시스템 프롬프트 저장됨" });
  }

  async function rebuildRag() {
    if (!selected || !selectedCanManageAssets) return;
    const result = await rebuildAgentRagIndex(selected.id);
    setRagStatus(`RAG 인덱스 ${result.chunk_count}개 청크 재생성 완료`);
    showToast({ kind: "success", title: "RAG 인덱스 재생성됨", message: `${result.chunk_count}개 청크를 갱신했습니다.` });
  }

  return {
    textAssetTitle, setTextAssetTitle, textAssetContent, setTextAssetContent, ragStatus,
    uploadAsset, removeAsset, addTextAsset, changeAssetMode, promoteAsset, rebuildRag,
  };
}
