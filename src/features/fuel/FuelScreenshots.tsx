import { Check, ImagePlus, LoaderCircle, Plus, RotateCcw, X, ZoomIn, ZoomOut } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { orderKey, parseFuelScreenshot, type FuelOrder, type FuelScan, type Region, type TextBox } from "../../domain/fuel/fuelScreenshot";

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
      scan.odometers.length === 1 ? scan.odometers[0].value + " km" : scan.odometers.length ? "里程" : "",
      scan.levels.length === 1 ? scan.levels[0].value + "%" : scan.levels.length ? "油位" : "",
    ]
      .filter(Boolean)
      .join(" · ") || "未匹配"
  );
}

export function FuelScreenshots({
  gallery,
  order,
  onSelect,
  onRemove,
}: {
  gallery: ReturnType<typeof useFuelScreenshots>;
  order?: FuelOrder;
  onSelect: (key: string) => boolean;
  onRemove: (photo: Photo) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [view, setView] = useState("");
  const [dragging, setDragging] = useState(false);
  const { photos, add, message, busy, retry } = gallery;
  const preview = photos.find((photo) => photo.url === view);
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
        <div className="scan-strip">
          <div className="scan-gallery">
            {photos.map((photo, index) => (
              <div key={photo.url} className="scan-tile">
                <button
                  type="button"
                  className="scan-thumb"
                  aria-haspopup="dialog"
                  title={"查看原图 " + (index + 1)}
                  onClick={() => setView(photo.url)}
                >
                  <img src={photo.url} alt={"截图 " + (index + 1)} />
                  <span title={photoLabel(photo)}>{photoLabel(photo)}</span>
                </button>
                <button type="button" title={"移除截图 " + (index + 1)} className="scan-remove" onClick={() => onRemove(photo)}>
                  <X size={13} />
                </button>
              </div>
            ))}
          </div>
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
            <LoaderCircle size={14} className="spin" /> 正在识别 {photos.filter((p) => p.scan || p.error).length + 1}/
            {photos.length}
          </>
        ) : photos.length ? (
          <>
            {photos.filter((p) => p.scan).length} / {photos.length} 张已识别
            {photos.some((photo) => photo.scan?.partial) && " · 有订单未截全"}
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
        <ScreenshotPreview
          photo={preview}
          order={order}
          onClose={() => setView("")}
          onSelect={(key) => {
            if (onSelect(key)) setView("");
          }}
        />
      )}
    </div>
  );
}

function regionStyle({ x, y, width, height }: Region) {
  return { left: x * 100 + "%", top: y * 100 + "%", width: width * 100 + "%", height: height * 100 + "%" };
}

function ScreenshotPreview({ photo, order, onClose, onSelect }: {
  photo: Photo;
  order?: FuelOrder;
  onClose: () => void;
  onSelect: (key: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const orders = photo.scan?.orders ?? [];
  const readings = photo.scan ? [...photo.scan.odometers, ...photo.scan.levels] : [];
  const selected = order && orders.find((item) => orderKey(item) === orderKey(order));
  const target = selected?.region ?? readings[0]?.region ?? orders[0]?.region;

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  useEffect(() => {
    const area = scroller.current;
    if (!area || !loaded || !target) return;
    area.scrollTop = (target.y + target.height / 2) * area.scrollHeight - area.clientHeight / 2;
    area.scrollLeft = (target.x + target.width / 2) * area.scrollWidth - area.clientWidth / 2;
  }, [loaded, target, zoom]);

  return (
    <dialog
      aria-label="截图预览"
      className="scan-preview"
      ref={dialog}
      onCancel={onClose}
      onKeyDown={(event) => event.stopPropagation()}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <header>
        <strong>{orders.length && !failed ? "从原图选择订单" : "截图预览"}</strong>
        {!failed && (
          <button type="button" className="icon-button" title={zoom ? "缩小图片" : "放大图片"} onClick={() => setZoom(!zoom)}>
            {zoom ? <ZoomOut size={19} /> : <ZoomIn size={19} />}
          </button>
        )}
        <button type="button" className="icon-button" title="关闭预览" onClick={onClose}><X size={19} /></button>
      </header>
      <div ref={scroller} className="scan-source">
        {failed ? <p role="alert">浏览器无法预览此格式，请在相册核对原图。</p> : (
          <div className={zoom ? "zoom" : ""}>
            <img src={photo.url} alt="加油截图" onLoad={() => setLoaded(true)} onError={() => setFailed(true)} />
            {readings.map(({ region }, i) => <span key={i} style={regionStyle(region)} />)}
            {orders.map((item, index) => (
              <button
                type="button"
                key={index}
                style={regionStyle(item.region)}
                aria-pressed={item === selected}
                aria-label={["选择订单", item.date, item.time, item.paidAmount && "¥" + item.paidAmount].filter(Boolean).join(" ")}
                onClick={() => onSelect(orderKey(item))}
              >
                {item === selected && <Check size={20} />}
              </button>
            ))}
          </div>
        )}
      </div>
    </dialog>
  );
}
