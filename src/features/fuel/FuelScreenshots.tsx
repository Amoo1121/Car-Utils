import { ImagePlus, LoaderCircle, Plus, RotateCcw, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { parseFuelScreenshot, type FuelOrder, type FuelScan, type Region, type TextBox } from "../../domain/fuel/fuelScreenshot";

type Photo = { file: File; url: string; scan?: FuelScan; error?: string };
const accept = "image/jpeg,image/png,image/heic,image/heif,.heic,.heif";
const limit = 8;

async function recognize(file: File, signal: AbortSignal) {
  const res = await fetch("/api/fuel/recognize", {
    method: "POST",
    body: file,
    credentials: "same-origin",
    redirect: "error",
    headers: { "Content-Type": "application/octet-stream" },
    signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
  });
  if (res.status === 401) throw new Error("登录已过期，请重新登录。");
  if (res.status === 404) throw new Error("本机服务尚未更新，请重新构建并启动。");
  const data = (await res.json()) as { message?: string; boxes?: TextBox[] };
  if (!res.ok || !Array.isArray(data.boxes)) throw new Error(data.message || "未能读取图片，请重试。");
  return parseFuelScreenshot(data.boxes);
}

export function useFuelScreenshots() {
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [message, setMessage] = useState("");
  const urls = useRef(new Set<string>());
  const waiting = photos.find((photo) => !photo.scan && !photo.error);
  const add = useCallback((files: FileList) => {
    const next: Photo[] = [];
    const errors = new Set<string>();
    for (const file of files) {
      if (urls.current.size >= limit) {
        errors.add("一次最多 8 张。");
        break;
      }
      if (!/^image\/(jpeg|png|heic|heif)$/i.test(file.type) && !/\.(png|jpe?g|heic|heif)$/i.test(file.name)) {
        errors.add("仅支持 PNG、JPEG 和 HEIC。");
        continue;
      }
      if (!file.size || file.size > 10 * 1024 * 1024) {
        errors.add("图片为空或超过 10 MB。");
        continue;
      }
      const url = URL.createObjectURL(file);
      urls.current.add(url);
      next.push({ file, url });
    }
    setMessage([...errors].join(" "));
    setPhotos((current) => [...current, ...next]);
  }, []);

  useEffect(() => {
    const current = urls.current;
    const paste = (event: ClipboardEvent) => {
      if (event.clipboardData?.files.length) {
        event.preventDefault();
        add(event.clipboardData.files);
      }
    };
    document.addEventListener("paste", paste);
    return () => {
      document.removeEventListener("paste", paste);
      current.forEach((url) => URL.revokeObjectURL(url));
      current.clear();
    };
  }, [add]);

  function change(photo: Photo, changes: Partial<Photo>) {
    setPhotos((current) => current.map((item) => (item === photo ? { ...item, ...changes } : item)));
  }

  // Process one screenshot at a time. Removing it or closing the sheet cancels its request.
  useEffect(() => {
    if (!waiting) return;
    const controller = new AbortController();
    recognize(waiting.file, controller.signal)
      .then((scan) => {
        if (!controller.signal.aborted) change(waiting, { scan });
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        change(waiting, {
          error: error instanceof TypeError || error instanceof DOMException ? "未能连接本机识别服务，请重试。" : error.message,
        });
      });
    return () => controller.abort();
  }, [waiting]);

  function remove(photo: Photo) {
    setPhotos((current) => current.filter((item) => item !== photo));
    urls.current.delete(photo.url);
    URL.revokeObjectURL(photo.url);
    setMessage("");
  }
  return { photos, add, remove, message, busy: Boolean(waiting), retry: (photo: Photo) => change(photo, { error: undefined }) };
}

function photoLabel({ scan, error }: Photo) {
  if (error) return "识别失败";
  if (!scan) return "识别中";
  return (
    [
      scan.orders.length ? "订单 × " + scan.orders.length : "",
      scan.odometers.length ? "里程" : "",
      scan.levels.length ? "油位" : "",
    ]
      .filter(Boolean)
      .join(" · ") || "未匹配"
  );
}

export function FuelScreenshots({
  gallery,
  order,
  onRemove,
}: {
  gallery: ReturnType<typeof useFuelScreenshots>;
  order?: FuelOrder;
  onRemove: (photo: Photo) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [view, setView] = useState("");
  const [dragging, setDragging] = useState(false);
  const { photos, add, message, busy, retry } = gallery;
  const preview = photos.find((photo) => photo.url === view);
  const regions: Region[] = [];
  if (preview?.scan) {
    const { orders, odometers, levels } = preview.scan;
    if (order && orders.includes(order)) regions.push(order.region);
    regions.push(...[...odometers, ...levels].map((item) => item.region));
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
  return (
    <div
      className={"scan-upload" + (dragging ? " dragging" : "")}
      onDragOver={(event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        add(event.dataTransfer.files);
      }}
    >
      <input
        hidden
        ref={input}
        type="file"
        accept={accept}
        multiple
        aria-label="选择加油截图"
        onChange={(event) => {
          if (event.target.files) add(event.target.files);
          event.target.value = "";
        }}
      />
      {photos.length === 0 ? (
        <button className="scan-drop" data-autofocus type="button" onClick={() => input.current?.click()}>
          <ImagePlus size={32} />
          <strong>选择、拖入或粘贴截图</strong>
          <span>加油订单 · 加油前后油位 · 总里程</span>
          <small>支持一次选择多张，可分次添加</small>
        </button>
      ) : (
        <div className="scan-gallery">
          {photos.map((photo, index) => (
            <div key={photo.url} className="scan-tile">
              <button
                type="button"
                className="scan-thumb"
                aria-pressed={view === photo.url}
                title={"查看原图 " + (index + 1)}
                onClick={() => setView(view === photo.url ? "" : photo.url)}
              >
                <img src={photo.url} alt={"截图 " + (index + 1)} />
                <span>{photoLabel(photo)}</span>
              </button>
              <button type="button" title={"移除截图 " + (index + 1)} className="scan-remove" onClick={() => onRemove(photo)}>
                <X size={13} />
              </button>
            </div>
          ))}
          {photos.length < limit && (
            <button type="button" className="scan-more" title="添加截图" onClick={() => input.current?.click()}>
              <Plus size={20} />
              添加
            </button>
          )}
        </div>
      )}
      <div className="scan-status" role="status">
        {busy ? (
          <>
            <LoaderCircle size={14} className="spin" /> 正在本机识别 {photos.filter((p) => p.scan || p.error).length + 1}/
            {photos.length}
          </>
        ) : local ? (
          "仅在本机识别，不保存原图"
        ) : (
          "图片将发送到 " + location.host + " 识别，不保存原图"
        )}
      </div>
      {message && (
        <p className="form-error" role="alert">
          {message}
        </p>
      )}
      {photos.map(
        (photo, index) =>
          photo.error && (
            <p key={photo.url} className="form-error" role="alert">
              图 {index + 1} · {photo.error}{" "}
              <button type="button" className="link-button" onClick={() => retry(photo)}>
                <RotateCcw size={13} /> 重试
              </button>
            </p>
          ),
      )}
      {preview && (
        <div className="scan-source">
          <button type="button" className="link-button" onClick={() => setView("")}>
            收起原图
          </button>
          <div>
            <img src={preview.url} alt="原始截图预览（浏览器不支持的格式请在相册核对）" />
            {regions.map(({ x, y, width, height }, i) => (
              <span
                key={i}
                style={{ left: x * 100 + "%", top: y * 100 + "%", width: width * 100 + "%", height: height * 100 + "%" }}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
