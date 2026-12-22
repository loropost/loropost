"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Upload, Images, Check, Plus, Trash2, Play, ExternalLink } from "lucide-react";
import { useSearch, SearchBox } from "./search";
import type { Asset } from "@loro/contracts/index";
import {
  api,
  requestId,
  useQuery,
  useStudio,
  Empty,
  Spinner,
  Modal,
  MediaThumb,
  State,
  useAction,
} from "./common";
type MediaList = { items: Asset[]; hasMore: boolean };
export function FileUpload({
  onReady,
  onPending,
  remaining,
  dropZone,
  onError,
}: {
  onReady?: (asset: Asset) => void;
  onPending?: (pending: boolean) => void;
  remaining?: number;
  dropZone?: ReactNode;
  onError?: (message: string) => void;
}) {
  const { brand, t, notify, refresh } = useStudio();
  const picker = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState("");
  const [dragging, setDragging] = useState(false);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  function report(message: string) {
    if (onError) onError(message);
    else notify(message, true);
  }
  async function upload(files: File[]) {
    if (!files.length || controller.current || picker.current?.matches(":disabled")) return;
    onError?.("");
    if (remaining !== undefined && files.length > remaining) {
      report(t("mediaLimit"));
      return;
    }
    onPending?.(true);
    controller.current = new AbortController();
    const signal = controller.current.signal,
      brandId = brand.id;
    try {
      for (const [index, file] of files.entries()) {
        if (signal.aborted) break;
        const status = (state: string) =>
          setProgress(t(state) + " " + (index + 1) + "/" + files.length);
        status("uploading");
        const data = await api<{ url: string; headers: Record<string, string>; mediaId: string }>(
          "create_upload",
          { brandId, requestId: requestId(), name: file.name, size: file.size, mime: file.type },
          signal,
        );
        const response = await fetch(data.url, {
          method: "PUT",
          body: file,
          headers: data.headers,
          credentials: "omit",
          redirect: "error",
          signal,
        });
        if (!response.ok) throw new Error("upload_failed");
        await api(
          "complete_upload",
          { brandId, requestId: requestId(), mediaId: data.mediaId },
          signal,
        );
        if (!onReady && index === 0) refresh();
        if (onReady) {
          status("verifying");
          let verified = false;
          for (let attempt = 0; attempt < 120 && !signal.aborted; attempt++) {
            await new Promise((resolve) => setTimeout(resolve, 1250));
            const result = await api<MediaList>(
              "list_media",
              { brandId, mediaId: data.mediaId },
              signal,
            );
            const asset = result.items[0];
            if (asset?.status === "invalid") throw new Error(asset.errorCode || "invalid_media");
            if (asset?.status === "ready") {
              verified = true;
              onReady(asset);
              break;
            }
          }
          if (!verified && !signal.aborted) throw new Error("verificationPending");
        }
      }
    } catch (error) {
      if (!signal.aborted)
        report(
          t(error instanceof Error && !(error instanceof TypeError) ? error.message : "upload_failed"),
        );
    } finally {
      controller.current = null;
      if (!signal.aborted) onPending?.(false);
      setProgress("");
      refresh();
    }
  }
  const control = (
    <>
      <input
        type="file"
        ref={picker}
        hidden
        multiple
        accept="video/mp4,image/jpeg,image/png"
        aria-label={t("upload")}
        onChange={(event) => {
          void upload(Array.from(event.target.files ?? []));
          event.target.value = "";
        }}
      />
      <button
        type="button"
        className="secondary"
        disabled={!!progress || remaining === 0}
        onClick={() => picker.current?.click()}
      >
        {progress ? <Spinner /> : <Upload size={16} />}
        {progress || t("upload")}
      </button>
    </>
  );
  if (!dropZone) return control;
  return (
    <div
      className={"media-drop" + (dragging ? " dragging" : "")}
      onDragOver={(event) => {
        event.preventDefault();
        if (event.dataTransfer.types.includes("Files") && !progress && remaining !== 0)
          setDragging(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        void upload(Array.from(event.dataTransfer.files));
      }}
    >
      <div className="drop-copy">
        <Images size={22} />
        <span>
          <b>{t("dropMedia")}</b>
          <small>{t("uploadHelp")}</small>
        </span>
      </div>
      <div className="row wrap">
        {control}
        {dropZone}
      </div>
    </div>
  );
}
export function MediaGrid({
  selected = [],
  choose,
}: {
  selected?: string[];
  choose?: (asset: Asset) => void;
}) {
  const { brand, t, refresh, edit } = useStudio();
  const [format, setFormat] = useState(""),
    [status, setStatus] = useState(""),
    [order, setOrder] = useState("newest"),
    [detail, setDetail] = useState<Asset>();
  const { text, setText, search, offset, setOffset } = useSearch([format, status, order]);
  const filtered = Boolean(text || format || status);
  const reset = () => {
    setText("");
    setFormat("");
    setStatus("");
    setOrder("newest");
  };
  const { data, error, refetch } = useQuery<MediaList>("list_media", {
    brandId: brand.id,
    limit: 24,
    search,
    format: format || undefined,
    status: status || undefined,
    order,
    offset,
  });
  useEffect(() => {
    if (!data?.items.some((item) => item.status === "verifying")) return;
    const timer = setTimeout(() => {
      if (!document.hidden) refetch();
    }, 2200);
    return () => clearTimeout(timer);
  }, [refetch, data]);
  const { run, busy } = useAction();
  return (
    <>
      <div className="filters collection-filters">
        <SearchBox label="searchMedia" text={text} setText={setText} />
        <select
          aria-label={t("format")}
          value={format}
          onChange={(event) => setFormat(event.target.value)}
        >
          <option value="">{t("allFormats")}</option>
          <option value="image">{t("image")}</option>
          <option value="video">{t("video")}</option>
        </select>
        <select
          aria-label={t("status")}
          value={status}
          onChange={(event) => setStatus(event.target.value)}
        >
          <option value="">{t("allStates")}</option>
          {["ready", "uploading", "verifying", "invalid"].map((item) => (
            <option key={item} value={item}>
              {t(item)}
            </option>
          ))}
        </select>
        <select
          aria-label={t("sortBy")}
          value={order}
          onChange={(event) => setOrder(event.target.value)}
        >
          {["newest", "largest", "oldest"].map((item) => (
            <option key={item} value={item}>
              {t(item)}
            </option>
          ))}
        </select>
        {(filtered || order !== "newest") && (
          <button type="button" className="text-btn" onClick={reset}>
            {t("clearFilters")}
          </button>
        )}
      </div>
      {error ? (
        <p className="error">{error}</p>
      ) : !data ? (
        <Spinner />
      ) : !data.items.length ? (
        <Empty
          icon={<Images />}
          title={t(filtered ? "noMatchingMedia" : "emptyLibrary")}
          detail={filtered ? undefined : t("uploadHelp")}
        />
      ) : (
        <div className={"media-grid" + (choose ? " small" : "")}>
          {data.items.map((asset) => {
            const checked = selected.includes(asset.id);
            return (
              <button
                type="button"
                key={asset.id}
                className="media-tile"
                aria-pressed={checked}
                disabled={!!choose && asset.status !== "ready"}
                onClick={() => (choose ? choose(asset) : setDetail(asset))}
              >
                <div className="media-frame">
                  {asset.status === "ready" ? (
                    <MediaThumb large id={asset.id} />
                  ) : (
                    <State value={asset.status} />
                  )}
                  {asset.durationMs ? (
                    <span className="duration">
                      <Play size={11} />
                      {Math.round(asset.durationMs / 1000)}s
                    </span>
                  ) : null}
                  {checked && (
                    <span className="checked">
                      <Check size={16} />
                    </span>
                  )}
                </div>
                <b className="truncate">{asset.name}</b>
                {!choose && (
                  <small>
                    {asset.width ? asset.width + " × " + asset.height : ""} ·{" "}
                    {(asset.size / 1048576).toFixed(2)} MB
                  </small>
                )}
              </button>
            );
          })}
        </div>
      )}
      {data && (offset > 0 || data.hasMore) && (
        <div className="actions">
          <button
            type="button"
            className="secondary"
            disabled={!offset}
            onClick={() => setOffset(offset - 24)}
          >
            {t("previous")}
          </button>
          <button
            type="button"
            className="secondary"
            disabled={!data.hasMore}
            onClick={() => setOffset(offset + 24)}
          >
            {t("next")}
          </button>
        </div>
      )}
      {detail && (
        <Modal title={detail.name} close={() => setDetail(undefined)}>
          <div className="modal-body flow">
            {detail.status === "ready" ? (
              <>
                <AssetPreview asset={detail} />
                <small className="resource-id">
                  {t("mediaId")} <code>{detail.id}</code>
                </small>
              </>
            ) : (
              <p>{t(detail.errorCode || detail.status)}</p>
            )}
            <div className="toolbar-row">
              <button
                className="icon-btn danger"
                title={t("delete")}
                aria-label={t("delete")}
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    if (!window.confirm(t("deleteWarning"))) return;
                    await api("delete_media", {
                      brandId: brand.id,
                      mediaId: detail.id,
                      requestId: requestId(),
                    });
                    setDetail(undefined);
                    refresh();
                  })
                }
              >
                <Trash2 size={17} />
              </button>
              {detail.status === "ready" && (
                <>
                  <a
                    className="text-btn"
                    href={"/api/media/" + detail.id + "?original"}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {t("original")}
                    <ExternalLink size={15} />
                  </a>
                  <button
                    className="primary"
                    onClick={() => {
                      setDetail(undefined);
                      edit({ asset: detail });
                    }}
                  >
                    <Plus size={16} />
                    {t("useMedia")}
                  </button>
                </>
              )}
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
export function AssetPreview({ asset }: { asset: Asset }) {
  const src = "/api/media/" + asset.id + "?original";
  return asset.mime.startsWith("video") ? (
    <video controls preload="metadata" playsInline className="preview-file" src={src} />
  ) : (
    <img className="preview-file" alt={asset.name} src={src} />
  );
}
export function Library() {
  const { t } = useStudio();
  return (
    <div className="flow">
      <div className="toolbar-row">
        <p>{t("uploadHelp")}</p>
        <FileUpload />
      </div>
      <MediaGrid />
    </div>
  );
}
